"""Boot an isolated VGA animation and count actual colour changes on RFB."""
import argparse
from pathlib import Path
import socket
import struct
import subprocess
import tempfile
import time


def image(path, full=False, trace=False, delay=16):
    # Real mode BIOS boot sector. Mode 13h, cycle VGA colours 1..254 in
    # the top strip or full frame. Avoid relying on the guest RTC timer.
    init = bytes.fromhex('fa 31c0 8ed0 bc007c fb b81300 cd10 b800a0 8ec0 fc bb0100')
    words = 32000 if full else 2560
    loop = bytes.fromhex('88d8 88c4 31ff b9') + struct.pack('<H', words) + bytes.fromhex('f3ab')
    if trace:
        loop += bytes.fromhex('e6e9')  # emit AL to debugcon after painting, once per guest frame
    loop += bytes.fromhex('fec3 80fbff 7202 b301')
    if delay:
        loop += bytes.fromhex('ba') + struct.pack('<H', delay) + bytes.fromhex('31c9 e2fe 4a 75f9')
    code = init + loop + struct.pack('Bb', 0xeb, -len(loop)-2)
    with path.open('xb') as output:
        output.write((code.ljust(510, b'\0') + b'\x55\xaa').ljust(1024*1024, b'\0'))


def measure(port, bits, minimum, trace=None):
    deadline = time.monotonic() + 12
    while True:
        conn = None
        try:
            conn = socket.create_connection(('127.0.0.1', port), 3)
            if conn.recv(12, socket.MSG_PEEK):
                break
            conn.close()
        except OSError:
            if conn is not None:
                conn.close()
            if time.monotonic() >= deadline:
                raise
        if time.monotonic() >= deadline:
            raise TimeoutError('No VNC greeting')
        time.sleep(.1)
    with conn, conn.makefile('rb') as stream:
        conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        def read(n):
            buf = stream.read(n)
            if len(buf) != n:
                raise EOFError('Short RFB message')
            return buf

        if read(12) != b'RFB 003.008\n':
            raise ValueError('Expected RFB 3.8')
        conn.sendall(b'RFB 003.008\n')
        if 1 not in read(read(1)[0]):
            raise ValueError('Test server must use local unauthenticated RFB')
        conn.sendall(b'\x01')
        if read(4) != bytes(4):
            raise ValueError('VNC handshake failed')
        conn.sendall(b'\x01')
        w, h, length = struct.unpack('>HH16xI', read(24))
        read(length)
        fmt = (16, 31, 63, 31, 11, 5) if bits == 16 else (24, 255, 255, 255, 16, 8)
        depth, *channels = fmt
        conn.sendall(struct.pack('>BxxxBBBBHHHBBBxxx', 0, bits, depth, 0, 1, *channels, 0)
                     + struct.pack('>BBHii', 2, 0, 2, 0, -223))
        incremental = 0
        last = None
        changes = []
        start = time.monotonic() + 1.8
        initial = None
        while time.monotonic() < start + 5:
            conn.sendall(struct.pack('>BBHHHH', 3, incremental, 0, 0, w, h))
            incremental = 1
            kind, count = struct.unpack('>BxH', read(4))
            if kind:
                raise ValueError(f'Unexpected message {kind}')
            for _ in range(count):
                x, y, width, height, encoding = struct.unpack('>HHHHi', read(12))
                if encoding == -223:
                    w, h, incremental = width, height, 0
                    continue
                if encoding != 0:
                    raise ValueError(f'Unexpected encoding {encoding}')
                data = read(width * height * (bits // 8))
                if x == y == 0 and data:
                    pixel = data[:bits // 8]
                    now = time.monotonic()
                    if trace and initial is None and now >= start:
                        initial = trace.stat().st_size
                    if pixel != last and start <= now < start + 5:
                        changes.append(now)
                    last = pixel
        gaps = sorted((b-a)*1000 for a,b in zip(changes, changes[1:]))
        fps = len(changes) / 5
        p95 = gaps[int(.95*len(gaps))] if gaps else float('inf')
        print(f'{w}x{h} {bits}bpp, {fps:.1f} changes/s, p95 gap {p95:.1f} ms')
        if trace and initial is not None:
            print(f'Guest paint rate: {(trace.stat().st_size-initial)/5:.1f}/s')
        if minimum is not None and fps < minimum:
            raise SystemExit(f'Below {minimum} changes/s')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qemu', type=Path)
    parser.add_argument('--bios', type=Path)
    parser.add_argument('--image', type=Path, help='Only write the test disk for Android')
    parser.add_argument('--port', type=int, help='Use an existing local Android forward')
    parser.add_argument('--bits', type=int, choices=[16, 32], default=32)
    parser.add_argument('--min-fps', type=float, default=40)
    parser.add_argument('--svga', action='store_true', help='Use the Windows VMware SVGA 3D device')
    parser.add_argument('--full', action='store_true', help='Repaint the entire VGA framebuffer')
    parser.add_argument('--trace-source', action='store_true', help='Count guest paints independently of VNC')
    parser.add_argument('--report-only', action='store_true', help='Collect a diagnostic alongside the gated measurement')
    parser.add_argument('--delay-loops', type=int, default=16, help='Guest CPU pacing loops per paint')
    args = parser.parse_args()
    if args.image:
        return image(args.image, args.full)
    if args.port:
        return measure(args.port, args.bits, args.min_fps)
    if not args.qemu:
        parser.error('Supply --qemu')
    with tempfile.TemporaryDirectory() as tmp:
        trace = Path(tmp) / 'paints.bin' if args.trace_source else None
        image(Path(tmp) / 'display.raw', args.full, args.trace_source, args.delay_loops)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        video = ['-vga', 'none', '-device', 'vmvga,3d=on,vgpu=9,vgamem_mb=128'] if args.svga else ['-vga', 'std']
        firmware = ['-L', args.bios.resolve()] if args.bios else []
        cmd = [args.qemu.resolve(), *firmware, '-machine', 'pc,vmport=on' if args.svga else 'pc', '-accel', 'tcg',
               '-m', '64', '-display', 'none', *video, '-nic', 'none', '-serial', 'none',
               '-monitor', 'none', '-drive', 'file=display.raw,format=raw,if=ide',
               '-vnc', f'127.0.0.1:{port-5900}']
        if trace:
            cmd += ['-debugcon','file:paints.bin','-global','isa-debugcon.iobase=0xe9']
        proc = subprocess.Popen(cmd, cwd=tmp, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            measure(port, args.bits, None if args.report_only else args.min_fps, trace)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


if __name__ == '__main__':
    main()
