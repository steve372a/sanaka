"""Check the packaged Android x86 engines on one connected USB device.

Run with python android/vmvga/tests/disk-check.py [APK] [--adb PATH].
Requires the Sanaka arm64 APK. Only creates private disposable test data.
"""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile


def check(adb, apk):
    def run(*args):
        return subprocess.check_output([adb, '-d', *args], timeout=90, text=True).strip()

    work = run('shell', 'mktemp -d /data/local/tmp/sanaka-io.XXXXXXXX')
    if not re.fullmatch(r'/data/local/tmp/sanaka-io\.[a-zA-Z0-9]{8}', work):
        raise RuntimeError('Unexpected device workspace')

    def shell(command):
        return run('shell', '-T', f'cd {work} && export HOME=$PWD TMPDIR=$PWD '
                   f'LD_LIBRARY_PATH=$PWD && {command}')

    try:
        engines = ('libqemu-system-x86_64.so', 'libqemu-system-i386.so')
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(apk) as archive:
            folder = Path(tmp)
            for name in archive.namelist():
                file = Path(name).name
                if name.startswith('lib/arm64-v8a/') and file.endswith('.so'):
                    if file.startswith('libqemu-system-') and file not in engines:
                        continue
                    file = file[:-3] if '.so.' in file else file
                elif not (name.startswith('assets/bios/') and file.endswith('.bin')):
                    continue
                (folder / file).write_bytes(archive.read(name))
            # Non-zero backing bytes catch damage outside the requested range.
            data = bytearray(bytes(range(256)) * 16384)
            (folder / 'base.raw').write_bytes(data)
            run('push', str(folder) + '/.', work + '/')
        shell('chmod 400 base.raw && chmod 700 libqemu-*.so')
        writes = [(0, 4, 0x91), (64, 64, 0x37), (256, 256, 0x88),
                  (2048, 4, 0x52), (63, 2, 0x6a)]
        commands = []
        for offset, length, value in writes:
            data[offset*1024:(offset+length)*1024] = bytes([value]) * (length*1024)
            fua = '-f ' if offset == 2048 else ''
            commands.append(f'echo \'qemu-io io "write {fua}-P {value} {offset}k {length}k"\'')
        # Adjacent outstanding requests carry different patterns. Complete
        # them before the explicit flush, then check every backing byte.
        async_count = 24
        for i in range(async_count):
            offset = 1024 + 32 * i
            value = 160 + i
            data[offset*1024:(offset+32)*1024] = bytes([value]) * (32*1024)
            commands.append(f"echo 'qemu-io io \"aio_write -P {value} {offset}k 32k\"'")
        commands.append("echo 'qemu-io io \"aio_flush\"'")
        for i in range(async_count):
            offset = 1024 + 32 * i
            value = 160 + i
            commands.append(f"echo 'qemu-io io \"aio_read -P {value} {offset}k 32k\"'")
        commands.append("echo 'qemu-io io \"aio_flush\"'")
        commands.extend(['echo \'qemu-io io "flush"\'', 'echo quit'])
        for engine in engines:
            for local in (0, 1):
                disk = f'{engine}-{local}.qcow2'
                shell(f'./libqemu-img.so create -f qcow2 -F raw -b base.raw {disk}')
                shell(f'({"; ".join(commands)}) | SANAKA_LOCAL_IO={local} timeout 30 '
                      f'./{engine} -L . -S -machine q35 -m 128 -nic none -display none '
                      f'-serial none -monitor stdio -drive file={disk},format=qcow2,if=none,id=io '
                      '> monitor.log 2>&1')
                log = shell('cat monitor.log')
                if (log.count('wrote ') != len(writes) + async_count or
                        len(re.findall(r'read \d+/', log)) != async_count or
                        re.search('failed|error|unknown', log, re.I)):
                    raise RuntimeError(log)
                shell(f'./libqemu-img.so check {disk} && ./libqemu-img.so convert '
                      f'-f qcow2 -O raw {disk} result.raw')
                if shell('sha256sum result.raw').split()[0] != hashlib.sha256(data).hexdigest():
                    raise RuntimeError(f'Unexpected disk contents for {disk}')
                print(engine, 'SANAKA_LOCAL_IO=' + str(local), 'OK', flush=True)
    finally:
        run('shell', 'rm', '-rf', work)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('apk', nargs='?', default=Path(__file__).resolve().parents[3] /
                        'release/android/Sanaka-arm64.apk')
    parser.add_argument('--adb', default='adb')
    args = parser.parse_args()
    check(args.adb, args.apk)
