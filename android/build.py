"""Build a debug APK, or use --release with an external Sanaka signing key."""
from pathlib import Path
import copy, hashlib, io, json, os, shutil, subprocess, sys, tarfile, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from apk_signing import debug_key, release_key, sign_release

src = Path(__file__).resolve().parent
repo = src.parent
emulator = '--emulator' in sys.argv
build_dir = Path(os.environ.get('SANAKA_BUILD_DIR', repo / 'release'))
out = build_dir / ('android-emulator' if emulator else 'android')
cache = build_dir / 'android-sdk'
sdk = Path(os.environ.get('SANAKA_ANDROID_SDK', cache))
tools = sdk / 'build-tools/35.0.0'
platform = sdk / 'platforms/android-35/android.jar'
java = Path(os.environ['JAVA_HOME']) / 'bin'
assets = out / 'assets'
native = out / ('lib/x86_64' if emulator else 'lib/arm64-v8a')
packages = json.loads((src / 'packages.json').read_text())
libraries = json.loads((src / 'libraries.json').read_text())
emulator_targets = json.loads((src / 'emulator-targets.json').read_text())
systems = {name for name in libraries if name.startswith('qemu-system-')}
if emulator:
    packages.update(emulator_targets)
firmware = {'edk2-aarch64-code.fd', 'edk2-arm-code.fd', 'edk2-arm-vars.fd',
            'edk2-riscv-code.fd', 'edk2-riscv-vars.fd', 'opensbi-riscv64-generic-fw_dynamic.bin',
            'openbios-ppc', 'slof.bin', 'skiboot.lid', 'pnv-pnor.bin', 'qemu_vga.ndrv',
            'vof.bin', 'vof-nvram.bin', 'u-boot-sam460.bin', 'u-boot.e500',
            'pegasos1.dtb', 'pegasos2.dtb', 'vgabios-ramfb.bin', 'en-us', 'bios-256k.bin', 'bios.bin', 'vgabios-stdvga.bin', 'vgabios.bin', 'kvmvapic.bin',
            'linuxboot_dma.bin', 'multiboot_dma.bin', 'pvh.bin', 'vgabios-cirrus.bin', 'vgabios-vmware.bin',
            'vgabios-qxl.bin', 'vgabios-virtio.bin', 'edk2-i386-code.fd', 'edk2-x86_64-code.fd',
            'edk2-i386-vars.fd', 'edk2-licenses.txt', 'efi-e1000.rom', 'efi-e1000e.rom', 'efi-virtio.rom',
            'efi-pcnet.rom', 'efi-rtl8139.rom', 'efi-vmxnet3.rom', 'efi-ne2k_pci.rom', 'efi-eepro100.rom'}

def run(*args):
    subprocess.run([str(a) for a in args], check=True, cwd=out)

def fetch(name):
    test_binary = emulator and name in emulator_targets
    path, digest = (emulator_targets if test_binary else packages)[name]
    target = cache / (('x86_64-' if test_binary else 'aarch64-') + name + '.deb')
    if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        with urllib.request.urlopen('https://packages.termux.dev/apt/termux-main/' + path, timeout=90) as r:
            raw = r.read()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError('Unexpected package digest: ' + name)
        target.write_bytes(raw)
    return target

def prepare_runtime():
    sys.path.insert(0, str(cache / 'python'))
    from elftools.elf.elffile import ELFFile
    stamp = hashlib.sha256((src / 'packages.json').read_bytes() + (src / 'libraries.json').read_bytes() + (src / 'emulator-targets.json').read_bytes() + Path(__file__).read_bytes()).hexdigest()
    if (out / 'runtime.sha').exists() and (out / 'runtime.sha').read_text() == stamp:
        return
    found = set()
    with ThreadPoolExecutor(5) as pool:
        for deb in pool.map(fetch, packages):
            raw = deb.read_bytes()
            with tarfile.open(fileobj=io.BytesIO(raw[raw.index(b'data.tar.') + 60:])) as archive:
                for entry in archive:
                    if not entry.isfile():
                        continue
                    path = entry.name.split('/usr/')[-1]
                    name = Path(path).name
                    if path.startswith('share/qemu/') and name in firmware:
                        (assets / 'bios' / name).write_bytes(archive.extractfile(entry).read())
                        found.add(name)
                    elif (path.startswith('lib/') and '.so' in name) or path == 'bin/qemu-img' or path.startswith('bin/qemu-system-'):
                        data = archive.extractfile(entry).read()
                        if not data.startswith(b'\x7fELF'):
                            continue
                        elf = ELFFile(io.BytesIO(data))
                        dyn = elf.get_section_by_name('.dynamic')
                        soname = next((t.soname for t in dyn.iter_tags('DT_SONAME')), name)
                        if soname not in libraries:
                            continue
                        test_binary = emulator and deb.name.startswith('x86_64-')
                        abi, alignment = ('EM_X86_64', 4096) if test_binary else ('EM_AARCH64', 16384)
                        if elf['e_machine'] != abi or any(s['p_align'] < alignment for s in elf.iter_segments('PT_LOAD')):
                            raise ValueError('Unexpected ABI or page alignment: ' + name)
                        found.add(soname)
                        if soname.startswith('qemu-'):
                            filename = 'lib' + soname + '.so'
                        else:
                            filename = soname if soname.endswith('.so') else soname + '.so'
                        (native / filename).write_bytes(data)
    # System binaries are supplied by the native build or the host emulator cache.
    missing = set(libraries).union(firmware) - found - systems
    if missing:
        raise ValueError(missing)
    (out / 'runtime.sha').write_text(stamp)

def build():
    production = '--release' in sys.argv or '--release-090' in sys.argv
    if production and emulator:
        raise ValueError('Release builds require ARM64')
    key = release_key(build_dir) if production else debug_key(emulator)
    if not (repo / 'iso/sanaka-tools.iso').is_file():
        subprocess.run(['node', 'build/release-assets.js', '--iso'], cwd=repo, check=True)
    arm = build_dir / 'android3d'
    cores = [arm / ('lib' + name + '.so') for name in sorted(systems)]
    extra = [] if emulator else [arm / 'dx/libdxvk_d3d9.so', arm / 'dx/libsanaka-gpu-check.so',
                                 arm / 'gl/libsanakagl.so', arm / 'gl/libsanaka-renderer-probe.so']
    if '--release-090' in sys.argv:
        if emulator or '--reuse-native' not in sys.argv:
            raise ValueError('Release 0.9.0 requires the verified ARM64 native cache')
        pins = json.loads((src / 'native-0.9.0.json').read_text())
        overrides = Path(os.environ['SANAKA_RELEASE_NATIVE'])
        def pinned(file):
            if file.name not in pins:
                return file
            candidate = overrides / file.name
            if hashlib.sha256(candidate.read_bytes()).hexdigest() != pins[file.name]:
                raise ValueError('Wrong 0.9.0 native library: ' + file.name)
            return candidate
        cores, extra = list(map(pinned, cores)), list(map(pinned, extra))
    if not emulator and os.environ.get('SANAKA_EXPERIMENTAL_D3D11') == '1':
        extra.append(arm / 'dx/libdxvk_d3d11.so')
    for d in (out / 'res/drawable-xxxhdpi', assets / 'bios', native, cache):
        d.mkdir(exist_ok=True, parents=True)
    prepare_runtime()
    clang = Path(os.environ.get('SANAKA_NDK_CLANG',arm/'android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'))
    abi = 'x86_64' if emulator else 'aarch64'
    run(clang,'--target='+abi+'-linux-android28','-O2','-shared','-fPIC','-Wl,-z,max-page-size=16384',
        src/'available-cpus.c','-o',native/'libsanaka-cpus.so')
    run(clang,'--target='+abi+'-linux-android28','-O2','-shared','-fPIC','-Wl,-z,max-page-size=16384',
        src/'display.c','-ljnigraphics','-o',native/'libsanaka-display.so')
    run(clang,'--target='+abi+'-linux-android28','-O2','-pie','-fPIE','-Wl,-z,max-page-size=16384',
        src/'document-launch.c','-o',native/'libsanaka-document.so')
    shutil.copytree(repo / 'firmware/disk-arm64', assets / 'disk', dirs_exist_ok=True)
    shutil.copytree(repo / 'firmware/edk2', assets / 'bios', dirs_exist_ok=True)
    shutil.copy(repo / 'firmware' / 'COPYING.SourceHanSans', assets / 'SourceHanSans.txt')
    for lang in ('chn', 'eng'):
        shutil.copy(repo / 'firmware' / f'bios-sanaka-{lang}.bin', assets / 'bios')
        for arch in ('i386','x86_64'):
            shutil.copy(repo / 'firmware' / f'sanaka-{arch}-{lang}.efi', assets / 'bios')
    for name in ('COPYING', 'COPYING.LESSER'):
        shutil.copyfile(repo / 'firmware' / name, assets / ('SeaBIOS-' + name))
    if not emulator and '--reuse-native' not in sys.argv:
        subprocess.run([sys.executable, src / 'vmvga/build.py'], cwd=repo, check=True)
        subprocess.run([sys.executable, repo/'sanakagl/build.py','android',arm,arm/'gl'],check=True,
                       env=dict(os.environ, PATH=str(clang.parent)+os.pathsep+os.environ['PATH']))
    go = build_dir / 'go/bin' / ('go.exe' if os.name == 'nt' else 'go')
    subprocess.run([str(go) if go.exists() else 'go', 'build', '-trimpath', '-ldflags=-s -w -R 65536',
                    '-o', str(native / 'libsanaka-folder.so'), '.'], cwd=repo/'folder', check=True,
                   env=dict(os.environ, GOOS='android' if not emulator else 'linux', GOARCH='amd64' if emulator else 'arm64', CGO_ENABLED='0'))
    (assets / 'NET-LICENSE').unlink(missing_ok=True)
    if not emulator: shutil.copyfile(arm/'libusb-LICENSE', assets/'libusb-LICENSE')
    shutil.copyfile(repo/'node_modules/three/LICENSE',assets/'three-LICENSE')
    for license in ('GO-LICENSE', 'USB-LICENSE'):
        shutil.copyfile(repo / 'folder' / license, assets / license)
    if not emulator:
        shutil.copyfile(arm/'libqemu-img.so',native/'libqemu-img.so')
        if not all(p.is_file() for p in [*cores, *extra]):
            raise FileNotFoundError('Incomplete ARM64 runtime after native build')
        from elftools.elf.elffile import ELFFile
        # Refresh every guest from the same build, even on a dependency cache hit.
        for core in cores:
            with core.open('rb') as f:
                elf = ELFFile(f)
                if elf['e_machine'] != 'EM_AARCH64' or any(s['p_align'] < 16384 for s in elf.iter_segments('PT_LOAD')):
                    raise ValueError('Invalid ARM64 QEMU build or page alignment: ' + core.name)
            shutil.copyfile(core, native / core.name)
    if emulator:
        # Local Android emulator smoke tests use a separate Termux x86_64 cache.
        for name in json.loads((cache / 'x86_64-libs.json').read_text()):
            filename = 'lib' + name + '.so' if name.startswith('qemu-') else name if name.endswith('.so') else name + '.so'
            shutil.copyfile(cache / 'x86_64' / name, native / filename)
    (assets / 'bios/demo.img').unlink(missing_ok=True)  # Remove obsolete asset on incremental builds.
    for f in [repo / 'LICENSE', repo / 'NOTICE', src / 'packages.json', repo / 'iso/sanaka-tools.iso', repo / 'iso/sanaka-tools-linux.iso']:
        shutil.copyfile(f, assets / f.name)
    web = assets / 'web'
    if web.resolve().parent != assets.resolve():
        raise ValueError('Unexpected assets directory')
    subprocess.run(['node', 'node_modules/vite/bin/vite.js', 'build', '--config', 'vite.android.config.ts',
                    '--outDir', str(web)], cwd=repo, check=True)
    (assets / 'machines.json').unlink(missing_ok=True)
    vectors = out / 'res/drawable'
    vectors.mkdir(exist_ok=True)
    paths = json.loads((repo / 'src/assets/console-icons.json').read_text())
    paths.update({
        'layers': 'M2 8L12 3L22 8L12 13Z M2 12L12 17L22 12 M2 16L12 21L22 16',
        'sun': 'M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12 M12 2V4 M12 20V22 M2 12H4 M20 12H22 M5 5L6 6 M18 18L19 19 M5 19L6 18 M18 6L19 5',
        'moon': 'M21 13A9 9 0 1 1 11 3A7 7 0 0 0 21 13Z',
        'settings': 'M9 3L10 1H14L15 4L18 5L20 5L22 9L20 11V14L22 16L20 19L17 19L15 20L14 23H10L9 20L6 19L4 19L2 16L4 14V10L2 8L4 5L7 5Z M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12',
        'warning': 'M12 3L22 21H2Z M12 10V14 M12 17V17.2',
        'trash': 'M3 6H21M9 6V3H15V6 M5 6L6 21H18L19 6M10 10V17M14 10V17',
        'network': 'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M2 12H22 M12 2Q3 12 12 22Q21 12 12 2',
        'sound': 'M3 9H7L12 5V19L7 15H3Z M16 9Q19 12 16 15 M19 6Q25 12 19 18'
    })
    for name, path in paths.items():
        stroke = 3.5 if name == 'more' else 2
        fill = '#FFFFFFFF' if name == 'play' else '#00000000'
        (vectors / ('glyph_' + name + '.xml')).write_text(f'''<vector xmlns:android="http://schemas.android.com/apk/res/android"
          android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
          <path android:strokeColor="#FFFFFFFF" android:fillColor="{fill}" android:strokeWidth="{stroke}"
            android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="{path}" />
        </vector>''')
    Image.open(repo / 'assets/icons/sanakafish.png').resize((192,192), Image.Resampling.LANCZOS).save(out / 'res/drawable-xxxhdpi/fish.png')
    logo = Image.open(repo / 'assets/icons/fish.png').convert('RGBA')
    logo.thumbnail((384,384), Image.Resampling.LANCZOS)
    logo.save(out / 'res/drawable-xxxhdpi/brand.png')
    run(tools / 'aapt2', 'compile', '--dir', 'res', '-o', 'res.zip')
    run(tools / 'aapt2', 'link', '-I', platform, '--manifest', src / 'AndroidManifest.xml', '-A', assets,
        '-o', 'base.apk', 'res.zip')
    classes = out / 'classes'
    classes.mkdir(exist_ok=True)
    for f in classes.rglob('*.class'):
        f.unlink()
    sources = sorted(src.glob('*.java'))
    run(java / 'javac', '-encoding', 'UTF-8', '--release', '8', '-classpath', platform, '-d', classes, *sources)
    run(java / 'jar', 'cf', 'classes.jar', '-C', classes, '.')
    run(java / 'java', '-cp', tools / 'lib/d8.jar', 'com.android.tools.r8.D8', '--min-api', '28', '--lib', platform, '--output', 'dex.zip', 'classes.jar')
    # Rewrite aapt2's streaming ZIP entries before zipalign so local sizes and CRCs
    # agree with the central directory even for large compressed firmware files.
    with zipfile.ZipFile(out / 'unsigned.apk', 'w', zipfile.ZIP_DEFLATED, compresslevel=2) as apk:
        with zipfile.ZipFile(out / 'base.apk') as base:
            for entry in base.infolist():
                with base.open(entry) as source, apk.open(copy.copy(entry), 'w') as dest:
                    shutil.copyfileobj(source, dest, 1024 * 1024)
        with zipfile.ZipFile(out / 'dex.zip') as dex:
            apk.writestr('classes.dex', dex.read('classes.dex'))
        for lib in sorted(native.glob('*.so')):
            if lib.name != 'libqemu-vmvga.so':
                apk.write(lib, lib.relative_to(out).as_posix())
        for lib in extra:
            apk.write(lib, 'lib/arm64-v8a/' + lib.name)
        if not emulator:
            apk.write(arm / 'dx/LICENSE', 'assets/licenses/DXVK-Native.txt')
            apk.write(arm / 'gl/licenses/MojoShader.txt', 'assets/licenses/MojoShader.txt')
            apk.write(arm / 'qemu/COPYING', 'assets/licenses/QEMU.txt')
            apk.write(arm.parent / 'aero-build/vmvga/license.md', 'assets/licenses/VMVGA.md')
            apk.writestr('assets/licenses/VMVGA-MIT.txt', (arm / 'qemu/hw/display/vmware_vga_dxvk.c').read_text('utf8').split('*/')[0] + '*/')
    run(tools / 'zipalign', '-f', '-P', '16', '4', 'unsigned.apk', 'aligned.apk')
    signer = [java / 'java', '-jar', tools / 'lib/apksigner.jar']
    apk = out / ('Sanaka-emulator.apk' if emulator else 'Sanaka-arm64.apk')
    if production:
        sign_release(signer, key, out / 'aligned.apk', apk, legacy='--release-090' in sys.argv)
    else:
        if not key.exists():
            key.parent.mkdir(parents=True, exist_ok=True)
            run(java / 'keytool', '-genkeypair', '-keystore', key, '-storepass', 'android', '-keypass', 'android',
                '-alias', 'sanaka', '-dname', 'CN=Sanaka Local Debug', '-keyalg', 'RSA', '-validity', '10000')
        run(*signer, 'sign', '--ks', key, '--ks-pass', 'pass:android', '--out', apk, 'aligned.apk')
        run(*signer, 'verify', '--verbose', apk)
    run(tools / 'zipalign', '-c', '-P', '16', '4', apk)
    with zipfile.ZipFile(apk) as package:
        page = package.read('assets/web/android.html')
        for file in web.rglob('*'):
            if file.is_file() and package.read(file.relative_to(out).as_posix()) != file.read_bytes():
                raise ValueError('Invalid Android UI asset: ' + file.name)
        for ext in ['js', 'css']:
            if not any(f.name.encode() in page for f in (web / 'assets').glob('*.' + ext)):
                raise ValueError('Missing UI entry: ' + ext)
        if b'SanakaNative' not in package.read('classes.dex'):
            raise ValueError('Missing Android UI bridge')
        bad = package.testzip()
        if bad:
            raise ValueError('Corrupt APK entry: ' + bad)
        packaged = [f for f in package.infolist() if '/libqemu-system-' in f.filename]
        targets = {Path(f.filename).name[3:-3] for f in packaged}
        if targets != systems or len(packaged) != len(systems):
            raise ValueError(f'Unexpected or duplicate APK targets: {targets ^ systems}')
        if not emulator:
            if any(n.endswith('/libqemu-vmvga.so') for n in package.namelist()):
                raise ValueError('Unexpected standalone 3D runtime')
            for core in cores:
                if package.read('lib/arm64-v8a/' + core.name) != core.read_bytes():
                    raise ValueError('Stale QEMU runtime in APK: ' + core.name)
        for entry in packaged + [package.getinfo('lib/arm64-v8a/' + lib.name) for lib in extra]:
            with package.open(entry) as binary:
                header = binary.read(20)
                if header[:4] != b'\x7fELF' or int.from_bytes(header[18:20], 'little') != (62 if emulator else 183):
                    raise ValueError('Invalid packaged system ABI: ' + entry.filename)
        print('Guest targets:', ', '.join(sorted(targets)))
        print('Extracted native libraries:', sum(f.file_size for f in package.infolist() if f.filename.startswith('lib/')))
    print(apk, apk.stat().st_size)

if __name__ == '__main__':
    build()
