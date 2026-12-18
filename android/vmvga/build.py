"""Native ARM64 build, invoked by android/build.py after the SDK cache is ready.
Requires the prepared scripts/build-vmvga-windows.sh source workspace.
"""
import hashlib, io, json, os, shutil, subprocess, sys, tarfile, urllib.request, zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
repo = here.parents[1]
output = Path(os.environ.get('SANAKA_BUILD_DIR', repo / 'release'))
root = output / 'android3d'
base = output / 'aero-build'
msys = base / 'msys64'
termux = 'fd1b5c1141808dccee4e1d9a48c51d31c028b62c'
root.mkdir(parents=True, exist_ok=True)


def download(name, url, digest=None):
    path = root / name
    if not path.exists():
        tmp = path.with_suffix('.part')
        with urllib.request.urlopen(url, timeout=120) as response, tmp.open('wb') as dst:
            shutil.copyfileobj(response, dst)
        tmp.replace(path)
    if digest:
        with path.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                raise ValueError('Checksum mismatch for ' + name)
    return path


def dependencies():
    ndk = download('ndk.zip', 'https://dl.google.com/android/repository/android-ndk-r28c-windows.zip',
                   '6bec98ac2354d8a919760889a1a41d020132e5e8cfa1b1fe51610a72c36a466b')
    with zipfile.ZipFile(ndk) as archive:
        for name in archive.namelist():
            if ('/toolchains/llvm/prebuilt/windows-x86_64/' in name or name.endswith('/shader-tools/windows-x86_64/glslc.exe')) and not (root/name).exists():
                archive.extract(name, root)
    dx = download('dxvk.tgz', 'https://codeload.github.com/Joshua-Ashton/dxvk-native/tar.gz/refs/tags/native-1.9.2b',
                  'cc8779310632793f8ef3e9111584bcf3260d82f447ebed83dee91acf5af7ae71')
    with tarfile.open(dx) as archive:
        for m in archive:
            if m.isfile() and not (root/m.name).exists():
                archive.extract(m, root, filter='data')
    patches = root/'termux-packages-master/packages/qemu-system-x86-64-headless'
    patch_tar = download('termux.tgz', 'https://codeload.github.com/termux/termux-packages/tar.gz/' + termux)
    with tarfile.open(patch_tar) as archive:
        if archive.pax_headers.get('comment') != termux:
            raise ValueError('Unexpected Termux revision')
        for m in archive:
            if m.isfile() and '/packages/qemu-system-x86-64-headless/' in m.name:
                dst = patches / m.name.split('/packages/qemu-system-x86-64-headless/')[1]
                if not dst.resolve().is_relative_to(patches.resolve()):
                    raise ValueError('Invalid patch path')
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(archive.extractfile(m).read())
    return patches


def sysroot():
    prefix = root / 'prefix'
    manifest = json.loads((here.parent/'packages.json').read_text())
    for pkg in 'glib libpixman libslirp libandroid-shmem libandroid-support libandroid-execinfo libandroid-sysv-semaphore zlib libiconv libffi libpng dtc pcre2 zstd'.split():
        data = (output/'android-sdk'/f'aarch64-{pkg}.deb').read_bytes()
        if hashlib.sha256(data).hexdigest() != manifest[pkg][1]:
            raise ValueError('Invalid SDK package ' + pkg)
        with tarfile.open(fileobj=io.BytesIO(data[data.index(b'data.tar.')+60:])) as archive:
            for m in archive:
                rel = m.name.split('/usr/')[-1]
                if not m.isfile() or not rel.startswith(('include/', 'lib/')):
                    continue
                dst = prefix / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                content = archive.extractfile(m).read()
                if rel.endswith('.pc'):
                    content = content.replace(b'/data/data/com.termux/files/usr', prefix.as_posix().encode())
                if not dst.exists() or dst.read_bytes() != content:
                    dst.write_bytes(content)
                if '.so.' in dst.name:
                    dst.with_name(dst.name.split('.so.')[0]+'.so').write_bytes(content)


def prepare(patches):
    qemu = root / 'qemu'
    if not qemu.exists():
        stage = root / 'qemu-staging'
        shutil.copytree(base/'qemu-src', stage, ignore=shutil.ignore_patterns('.git', '__pycache__', 'build'))
        for number in ('0000','0002','0009','0014','0016','0017','0019'):
            patch = next(patches.glob(number + '-*.patch'))
            subprocess.run([msys/'usr/bin/patch.exe','-p1','--batch'], cwd=stage, check=True,
                           input=patch.read_bytes().replace(b'@TERMUX_PREFIX@',b'.'))
        stage.rename(qemu)
    if 'VMware SVGA 3D could not initialize' not in (qemu/'hw/display/vmware_vga.c').read_text('utf8'):
        raise RuntimeError('Prepare the desktop VMVGA source first')
    subprocess.run([sys.executable, repo/'scripts/prepare-vnc.py', qemu], check=True)
    subprocess.run([sys.executable, repo/'scripts/prepare-performance.py', qemu, '--android'], check=True)
    # qemu-img has no monitor. Accept only the descriptor supplied by our launcher.
    shutil.copyfile(here/'img-fdset.c',qemu/'stubs/fdset.c')
    jmp = root / 'jmp'
    shutil.copytree(patches/'setjmp-aarch64', jmp, dirs_exist_ok=True)
    (jmp/'private').mkdir(exist_ok=True)
    for header in jmp.glob('private-*.h'):
        shutil.copyfile(header, jmp/'private'/header.name[8:])
    for script in ('renderer.py','dx.py'):
        subprocess.run([sys.executable, here/script, root], check=True)


if __name__ == '__main__':
    from boot_experiment import build_mainline
    patches = dependencies()
    sysroot()
    prepare(patches)
    env = dict(os.environ, MSYSTEM='UCRT64', MSYS2_PATH_TYPE='inherit')
    subprocess.run([msys/'usr/bin/bash.exe','-lc', 'cd "$1" && bash "$2"', 'sanaka',
                    root.as_posix(), (here/'qemu.sh').as_posix()], check=True, env=env)
    build_mainline()
    subprocess.run([sys.executable, here/'mobile-engines.py'],check=True)
