"""Apply the same VNC source changes to pristine and cached Sanaka QEMU trees."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def prepare(source):
    patch = Path(__file__).with_name('qemu-vnc-60.patch').read_bytes().replace(b'\r\n', b'\n')
    files = ('ui/vnc.c', 'ui/vnc.h')
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        (work / 'ui').mkdir()
        for file in files:
            (work / file).write_bytes((source / file).read_bytes().replace(b'\r\n', b'\n'))
        # Work outside the enclosing Sanaka checkout. Never partially patch
        # a different upstream version or apply a second time on Android.
        def apply(*args):
            return subprocess.run(['git', '-c', 'core.autocrlf=false', 'apply', '--no-index', *args, '-'],
                                  cwd=work, input=patch, capture_output=True)
        if not apply('--reverse', '--check').returncode:
            print('Sanaka VNC already prepared:', source)
            return
        result = apply()
        if result.returncode:
            raise SystemExit(result.stderr.decode(errors='replace'))
        for file in files:
            shutil.copyfile(work / file, source / file)
        print('Prepared Sanaka VNC:', source)


if __name__ == '__main__':
    prepare(Path(sys.argv[1]).resolve())
