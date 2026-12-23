"""Boot the packaged firmware with bundled QEMU or the Linux distribution's QEMU."""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import time


def boot(resources, arch, uefi, language):
    firmware = resources / 'firmware'
    name = 'qemu-system-' + arch
    if sys.platform.startswith('linux'):
        cmd = [name]
    else:
        binary = resources / 'qemu/bin' / (name + ('.exe' if os.name == 'nt' else ''))
        cmd = [binary, '-L', resources / 'qemu/share/qemu']
    cmd += ['-machine', 'pc', '-accel', 'tcg', '-m', '256', '-vga', 'std', '-usb',
            '-display', 'none', '-nic', 'none', '-serial', 'none', '-monitor', 'none',
            '-debugcon', 'file:trace.log', '-global', 'isa-debugcon.iobase=0x402',
            '-fw_cfg', 'name=opt/sanaka/hold,string=2']
    with tempfile.TemporaryDirectory(prefix='sanaka-boot-') as tmp:
        trace = Path(tmp, 'trace.log')
        if uefi:
            shutil.copyfile(firmware / 'edk2/edk2-i386-vars.fd', Path(tmp, 'vars.fd'))
            code = str(firmware / f'edk2/edk2-{arch}-code.fd').replace(',', ',,')
            cmd += ['-drive', f'if=pflash,format=raw,readonly=on,file={code}',
                    '-drive', 'if=pflash,format=raw,file=vars.fd',
                    '-kernel', firmware / f'sanaka-{arch}-{language}.efi']
            marker = b'SN 0008 '
        else:
            cmd += ['-bios', firmware / f'bios-sanaka-{language}.bin']
            marker = b'Sanaka BIOS fade complete'
        proc = subprocess.Popen(cmd, cwd=tmp, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline and proc.poll() is None:
                if trace.exists() and marker in trace.read_bytes():
                    print(arch, 'UEFI' if uefi else 'Legacy', language, 'Sanaka splash completed', flush=True)
                    return
                time.sleep(0.1)
            tail = trace.read_bytes()[-500:] if trace.exists() else b''
            raise RuntimeError(f'{arch} UEFI={uefi} {language} failed, exit={proc.poll()}, trace={tail!r}')
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__ == '__main__':
    resources = Path(sys.argv[1]).resolve(strict=True)
    for arch in ('i386', 'x86_64'):
        for uefi in (False, True):
            for language in ('chn', 'eng'):
                boot(resources, arch, uefi, language)
