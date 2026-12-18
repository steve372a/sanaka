"""Build a diskless x86-64 test initrd. Optionally run Windows TCG engines in ABBA order.

Example: python android/vmvga/tests/tcg-check.py --windows qemu-system-x86_64.exe tcg-lab-jump.exe
The same initrd can be supplied to the Android CLI engine with -kernel and -initrd.
"""
import argparse
import gzip
import os
from pathlib import Path
import statistics
import subprocess
import tarfile
import threading
import time

here = Path(__file__).resolve().parent
release = here.parents[2] / 'release'
lab = release / 'tcg-lab'
tools = release / 'aero-build/msys64/ucrt64/bin'
initrd = lab / 'check.gz'


def build(cc, busybox):
    ram = bytearray()

    def add(name, mode, data=b'', device=(0, 0)):
        path = name.encode() + b'\0'
        fields = [len(ram)+1, mode, 0, 0, 1, 1, len(data), 0, 0, *device, len(path), 0]
        ram.extend(b'070701' + ''.join('%08x' % x for x in fields).encode() + path)
        ram.extend(bytes(-len(ram) % 4))
        ram.extend(data)
        ram.extend(bytes(-len(ram) % 4))

    lab.mkdir(parents=True, exist_ok=True)
    for name in ['bin', 'dev', 'proc', 'tmp', 'sys']:
        add(name, 0o40755)
    for name, major, minor in [('console', 5, 1), ('ttyS0', 4, 64), ('null', 1, 3), ('zero', 1, 5)]:
        add('dev/' + name, 0o20666, device=(major, minor))
    with tarfile.open(busybox, ignore_zeros=True) as archive:
        add('bin/busybox', 0o100755, archive.extractfile('bin/busybox.static').read())
    for name in ['ordered-stores', 'indirect-branch', 'code-alias']:
        subprocess.run([cc, '--target=x86_64-linux-gnu', '-O2', '-nostdlib', '-static',
                        '-fno-stack-protector', '-fuse-ld=lld', here/(name+'.c'),
                        '-o', lab/name], check=True)
        add('bin/'+name, 0o100755, (lab/name).read_bytes())
    add('init', 0o100755, b'''#!/bin/busybox sh
/bin/ordered-stores || echo FAIL
/bin/code-alias || echo FAIL
/bin/indirect-branch || echo FAIL
/bin/busybox poweroff -f
''')
    add('TRAILER!!!', 0)
    initrd.write_bytes(gzip.compress(ram, mtime=0))


def run(engine, kernel, index):
    cmd = [engine, '-L', release/'qemu/win/share', '-machine', 'pc', '-accel', 'tcg,thread=multi',
           '-smp', '2', '-cpu', 'qemu64', '-m', '512', '-display', 'none', '-monitor', 'none',
           '-nic', 'none', '-serial', 'stdio', '-vga', 'none', '-no-reboot', '-kernel', kernel,
           '-initrd', initrd, '-append', 'console=ttyS0 quiet loglevel=3 nokaslr rdinit=/init panic=-1']
    env = dict(os.environ, PATH=str(tools)+os.pathsep+os.environ['PATH'])
    lines, marks = [], []
    with subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as proc:
        timeout = threading.Timer(120, proc.kill)
        timeout.start()
        try:
            for data in proc.stdout:
                line = data.decode(errors='replace').strip()
                now = time.perf_counter()
                if line in ('BRANCH BEGIN', 'PASS 24000000 indirect calls'):
                    marks.append(now)
                lines.append(f'{now:.6f} {line}')
            status = proc.wait()
        finally:
            timeout.cancel()
    log = lab / f'{engine.stem}-{index}.log'
    text = '\n'.join(lines)
    log.write_text(text, encoding='utf8')
    if status or len(marks) != 4 or 'FAIL' in text or not all(t in text for t in
            ('BRANCH BEGIN', 'PASS 128 width', 'PASS 50000 cross-CPU',
             'PASS 2048 alias and remap cycles', 'Power down')):
        raise RuntimeError(f'Guest test failed, see {log}')
    print(engine.name, round(marks[-1] - marks[0], 4), flush=True)
    return marks[-1] - marks[0]


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    ndk = release/'android3d/android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin'
    cli.add_argument('--cc', type=Path, default=ndk/'clang.exe')
    cli.add_argument('--busybox', type=Path, default=release/'limbo-bench/busybox.tar.gz')
    cli.add_argument('--kernel', type=Path, default=release/'review/run/vmlinuz')
    cli.add_argument('--windows', type=Path, nargs=2, metavar=('BASE', 'TEST'))
    args = cli.parse_args()
    build(args.cc, args.busybox)
    if args.windows:
        a, b = [release/'aero-build/perf'/path for path in args.windows]
        runs = [run(exe, args.kernel, i) for i, exe in enumerate([a, b, b, a])]
        print('Indirect-call throughput change %+.2f%%' %
              (100 * (statistics.mean(runs[::3]) / statistics.mean(runs[1:3]) - 1)))
