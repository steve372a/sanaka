"""Link Android TCG engines against the seven-target QEMU build.

The normal build calls build_mainline with the bundled boot profile. Standalone
training and comparison modes remain isolated: train, plain, pgo, dispatch, lto,
tiertrain, tierplain, tier and arm64. The arm64 mode adds the physical TB cache,
code coverage masks and ordered stores on top of pgo for Android x86 guests.
The tier modes test on-demand retranslation with
and without a prebuilt profile. Use tier.profdata for tier and boot.profdata
for the other PGO builds, both under release/phase12. Use --profiles DIR
with pgo, arm64 or tier to merge raw training runs from train or tiertrain. No production
objects, staged sources or installed applications are replaced.
"""
import argparse
import copy
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

here = Path(__file__).resolve().parent
release = Path(os.environ.get('SANAKA_BUILD_DIR',here.parents[1] / 'release'))
out = release / 'phase12'
arm = release / 'android3d'
build = arm / 'build-multi'
msys = release / 'aero-build/msys64'
ndk = arm / 'android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin'
cores = ('x86_64', 'i386')


def profile_path(mode):
    return out / ('tier.profdata' if mode == 'tier' else 'boot.profdata')


def merge_profiles(mode, directory):
    prefix = 'tiertrain' if mode == 'tier' else 'train'
    inputs = sorted(directory.glob(f'{prefix}-*.profraw'))
    if not inputs or any(not f.stat().st_size for f in inputs):
        raise ValueError(f'Expected non-empty {prefix}-*.profraw files in {directory}')
    tool = ndk / 'llvm-profdata.exe'
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as work:
        merged = Path(work) / 'merged.profdata'
        subprocess.run([tool, 'merge', '--failure-mode=any', '-o', merged, *inputs], check=True)
        for function in ('helper_lookup_tb_ptr', 'tcg_gen_code'):
            info = subprocess.check_output([tool, 'show', '--counts', '--function='+function, merged], text=True)
            counts = re.search(r'Block counts: \[([\d, ]+)\]', info)
            if not counts or not any(map(int, counts[1].split(','))):
                raise ValueError(f'Missing execution counts for {function}')
        merged.replace(profile_path(mode))


def apply_overlay(patch, root, files=()):
    files = set(files) | set(re.findall(r'^--- a/(.+)$', patch.decode(), re.M))
    for file in files:
        dest = root / file
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(arm / 'qemu' / file, dest)
    subprocess.run([msys / 'usr/bin/patch.exe', '-p1', '--batch', '--fuzz=0'],
                   input=patch, check=True, cwd=root)


def prepare(fast=False, workspace=out):
    patch = (here / 'boot-experiment.patch').read_bytes().replace(b'\r\n', b'\n')
    # A fresh mobile tree may have been copied from a prepared Windows tree.
    # Reuse the two identical TCG changes in that case, including their headers.
    if 'Mix higher page bits' in (arm/'qemu/accel/tcg/tb-hash.h').read_text('utf8'):
        patch = patch[patch.index(b'--- a/accel/tcg/tcg-accel-ops.c'):]
    if fast:
        patch += (here / 'boot-dispatch.patch').read_bytes().replace(b'\r\n', b'\n')
    # Quoted includes prefer the source's directory. Stage every consumer of
    # tb-hash.h together so invalidation and lookup use identical hashing.
    files = ['accel/tcg/' + f for f in ('cpu-exec.c', 'tb-maint.c', 'translate-all.c', 'tb-jmp-cache.h', 'tb-hash.h', 'cputlb.c')]
    apply_overlay(patch, workspace / 'src', files)


def prepare_arm64(folder):
    # Preserve the common staging tree for ordinary PGO and training builds.
    dest = folder / 'arm-src'
    patch = (here / 'boot-arm64.patch').read_bytes().replace(b'\r\n', b'\n')
    modified = set(re.findall(r'^--- a/(.+)$', patch.decode(), re.M))
    files = modified | {'accel/tcg/' + f for f in ('cputlb.c', 'tb-hash.h',
                                                'translate-all.c', 'tcg-accel-ops.c')}
    for file in files:
        src = folder.parent / 'src' / file
        (dest / file).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src if src.is_file() else arm / 'qemu' / file, dest / file)
    subprocess.run([msys / 'usr/bin/patch.exe', '-p1', '--batch', '--fuzz=0'],
                   input=patch, check=True, cwd=dest)
    return files, modified


def compile_cores(mode, profile=None, workspace=out, prepare_variant=None, *, lab_lto=False):
    folder = workspace / mode
    folder.mkdir(parents=True, exist_ok=True)
    use_pgo = mode in ('pgo', 'dispatch', 'lto', 'tier', 'arm64')
    arm_files, arm_modified = prepare_arm64(folder) if mode == 'arm64' else (set(), set())
    variant_cfg = prepare_variant(folder) if prepare_variant else set()
    if lab_lto and (not prepare_variant or mode != 'arm64'):
        raise ValueError('Combined ThinLTO requires an ARM64 lab workspace')
    thin = mode == 'lto' or lab_lto
    training = mode in ('train', 'tiertrain')
    profile = profile or profile_path(mode)
    tier_files = set()
    if mode in ('tier', 'tierplain', 'tiertrain'):
        # This experiment uses a spare compile flag, included in QEMU's normal
        # TB key. Fail closed if the target revision has assigned it.
        header = (arm / 'qemu/include/exec/translation-block.h').read_text(encoding='utf8')
        masks = re.findall(r'^#define\s+CF_\w+\s+(0x[\da-fA-F]+)', header, re.M)
        if not masks or any(int(m, 16) & 0x80000 for m in masks):
            raise ValueError('No free tier flag for this QEMU version')
        patch = (here / 'boot-tier.patch').read_bytes().replace(b'\r\n', b'\n')
        tier_files = set(re.findall(r'^--- a/(.+)$', patch.decode(), re.M))
        apply_overlay(patch, folder / 'tier-src')
    hot = {'tcg/tcg.c', 'tcg/optimize.c', 'tcg/tcg-op.c', 'tcg/tcg-op-ldst.c',
           'accel/tcg/translator.c'}
    extra = {'accel/tcg/cpu-exec-common.c', 'util/qht.c', 'tcg/tcg-op-gvec.c',
             'tcg/tcg-op-vec.c', 'tcg/region.c',
             'target/i386/tcg/tcg-cpu.c', 'target/i386/tcg/cc_helper.c',
             'target/i386/tcg/system/excp_helper.c'} if thin else set()
    flags = '-fprofile-generate -fprofile-update=atomic' if training else ''
    if use_pgo and not profile.is_file():
        raise ValueError(f'Merge the training profiles into {profile} with llvm-profdata first')
    if use_pgo:
        flags = '-fprofile-use="' + profile.as_posix() + '"'
        # Reject stale CFG hashes instead of silently discarding hot functions.
        if mode in ('pgo', 'tier', 'arm64'):
            flags += ' -Werror=backend-plugin'
    # Reuse Meson's exact per-target defines, include paths and link order.
    lines = (build / 'build.ninja').read_text(encoding='utf8').splitlines()
    entries = {line.split()[1].rstrip(':'): i for i, line in enumerate(lines)
               if line.startswith('build ') and ': ' in line}
    rules = ['rule cc', ' command = clang --target=aarch64-linux-android30 $args -MD -MF $out.d -c $in -o $out',
             ' depfile = $out.d', ' deps = gcc',
             ' description = CC $out', 'rule link',
             ' command = clang --target=aarch64-linux-android30 @$out.rsp',
             ' rspfile = $out.rsp', ' rspfile_content = -o $out $in $args', ' description = LINK $out']
    compiled = {}
    prefix = os.path.relpath(folder, build).replace('\\', '/')
    source = os.path.relpath(workspace / 'src', build).replace('\\', '/')
    # QEMU assertions embed __FILE__ in the stripped binaries. Keep the source
    # names of the validated split build without sharing its files or objects.
    file_map = ''
    if prepare_variant is apply_mainline_tcg:
        staged_root = os.path.relpath(workspace, build).replace('\\', '/')
        file_map = f' -fmacro-prefix-map={staged_root}/=../../tcg-lab/split/'
    for arch in cores:
        idx = entries['qemu-system-' + arch]
        inputs = lines[idx].split(': c_LINKER_RSP ')[1].split(' |')[0].split()
        for i, obj in enumerate(inputs):
            if obj in compiled:
                inputs[i] = compiled[obj]
                continue
            j = entries.get(obj)
            if j is None or ': c_COMPILER ../qemu/' not in lines[j]:
                continue
            path = lines[j].split(': c_COMPILER ../qemu/')[1].split()[0]
            staged = (workspace / 'src' / path).is_file()
            if not staged and path not in extra and path not in hot and path not in tier_files:
                continue
            args = lines[j+3].split(' ARGS = ')[1]
            if path.startswith('target/i386/'):
                args = f'-I{source}/target/i386 ' + args
            src = (source if staged else '../qemu') + '/' + path
            profile_flags = '' if path in ('system/runstate.c', 'accel/tcg/tcg-accel-ops.c') else flags
            if use_pgo and (path in ('accel/tcg/cpu-exec.c', 'target/i386/tcg/translate.c') or
                            path in variant_cfg):
                # Keep profile data for unchanged functions in these large files.
                # LLVM skips individual functions with a changed control-flow hash.
                profile_flags += ' -Wno-error=backend-plugin'
            if path in arm_files:
                src = prefix + '/arm-src/' + path
                if path in arm_modified:
                    # These functions changed their CFG since the PGO run.
                    profile_flags = flags + ' -Wno-error=backend-plugin' if lab_lto else ''
            if path in tier_files:
                src = prefix + '/tier-src/' + path
                args = f'-iquote {source}/accel/tcg -DCF_SANAKA_HOT=0x80000 ' + args
                if path == 'accel/tcg/tcg-stats.c':
                    profile_flags = ''
            if thin:
                if path in extra:
                    profile_flags = ''
                args += ' -flto=thin -mtune=cortex-x2'
            args += f' -iquote ../qemu/{Path(path).parent.as_posix()} {profile_flags}{file_map}'
            target = prefix + '/' + obj.replace('/', '_')
            compiled[obj] = inputs[i] = target
            deps = ' | ' + os.path.relpath(profile, build).replace('\\', '/').replace(' ', '$ ') if use_pgo else ''
            rules.extend([f'build {target}: cc {src}{deps}', ' args = ' + args])
        link = lines[idx+1].split(' LINK_ARGS = ')[1]
        link = re.sub(r'"-Wl,-rpath,[^"]+"', '', link)
        if training:
            link += ' -fprofile-generate'
        if thin:
            link += ' -flto=thin -Wl,--lto-O3 -Wl,--thinlto-jobs=6'
        rules.extend([f'build {prefix}/{arch}: link ' + ' '.join(inputs), ' args = ' + link])
    for file in (workspace / 'src').rglob('*.c'):
        if not any(file.relative_to(workspace / 'src').as_posix().replace('/', '_') + '.o' in x for x in compiled):
            raise ValueError('Missing experimental object for ' + str(file))
    (folder / 'experiment.ninja').write_text('builddir = ' + prefix + '\n' + '\n'.join(rules) + '\n', encoding='utf8')
    env = dict(os.environ, PATH=os.pathsep.join(map(str, (ndk, msys / 'ucrt64/bin', os.environ['PATH']))))
    subprocess.run([msys / 'ucrt64/bin/ninja.exe', '-j10', '-f', prefix + '/experiment.ninja'], cwd=build, env=env, check=True)
    for arch in cores:
        subprocess.run([ndk / 'llvm-strip.exe', '-o', folder / f'libqemu-system-{arch}.so',
                        folder / arch], check=True)


def apply_mainline_tcg(folder):
    """Apply the validated Android ARM64 changes after the base PGO overlay.

    Both x86 targets share the same cache layout. Leave the other five QEMU
    targets and the desktop build untouched. The optional lab harness is not
    imported by the normal build.
    """
    workspace = folder.parent
    controller = 'hw/scsi/mptsas.c'
    dest = workspace / 'src' / controller
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(arm / 'qemu' / controller, dest)
    patch = (here / 'boot-tcg.patch').read_bytes().replace(b'\r\n', b'\n')
    subprocess.run([msys / 'usr/bin/patch.exe', '-p1', '--batch', '--fuzz=0', '--forward'],
                   input=patch, check=True, cwd=workspace)
    # file-posix.c is already staged by boot-experiment.patch. Keep the
    # Android I/O policy local to these two engines, never qemu-img or desktop.
    disk = 'block/file-posix.c'
    metadata = 'block/qcow2.c'
    shutil.copyfile(arm / 'qemu' / metadata, workspace / 'src' / metadata)
    patch = (here / 'boot-io.patch').read_bytes().replace(b'\r\n', b'\n')
    subprocess.run([msys / 'usr/bin/patch.exe', '-p1', '--batch', '--fuzz=0', '--forward'],
                   input=patch, check=True, cwd=workspace / 'src')
    return {'accel/tcg/cputlb.c', controller, disk, metadata}


def build_mainline():
    # Do not let an earlier training or dispatch run change the APK inputs.
    workspace = arm / 'tcg'
    profile = here / 'boot.profdata'
    if hashlib.sha256(profile.read_bytes()).hexdigest() != 'f4489338030cf3695e7d9873eb8230eb985bd146a5c7796f9fddf9ede2cd01d7':
        raise ValueError('Unexpected ARM64 boot profile')
    prepare(workspace=workspace)
    compile_cores('arm64', profile, workspace, prepare_variant=apply_mainline_tcg)
    for arch in cores:
        lib = f'libqemu-system-{arch}.so'
        (workspace / 'arm64' / lib).replace(arm / lib)


def package(mode):
    """Preserve the APK payload except for the explicitly rebuilt engines."""
    sdk = release / 'android-sdk/build-tools/35.0.0'
    java = Path(os.environ['JAVA_HOME']) / 'bin/java.exe'
    signer = [java, '-jar', sdk / 'lib/apksigner.jar']
    base = release / 'android/Sanaka-arm64.apk'
    apk = out / f'Sanaka-arm64-Boot-{mode}-experimental.apk'
    engines = {f'lib/arm64-v8a/libqemu-system-{a}.so': out / mode / f'libqemu-system-{a}.so'
               for a in cores}

    def certificate(path):
        text = subprocess.check_output([*signer, 'verify', '--print-certs', path], text=True)
        return next(line for line in text.splitlines() if 'certificate SHA-256 digest:' in line)

    def contents(z):
        return [n for n in z.namelist() if not n.startswith('META-INF/')]

    with tempfile.TemporaryDirectory(dir=out) as tmp, zipfile.ZipFile(base) as original:
        unsigned = Path(tmp) / 'unsigned.apk'
        aligned = Path(tmp) / 'aligned.apk'
        signed = Path(tmp) / 'signed.apk'
        payload = contents(original)
        if len(set(payload)) != len(payload) or not engines.keys() <= set(payload) or \
                sum('/libqemu-system-' in n for n in payload) != 7:
            raise ValueError('Expected a unified seven-target APK')
        with zipfile.ZipFile(unsigned, 'w') as dest:
            for name in payload:
                info = copy.copy(original.getinfo(name))
                info.extra = b''
                data = engines[name].read_bytes() if name in engines else original.read(name)
                dest.writestr(info, data, compresslevel=2)
        subprocess.run([sdk / 'zipalign.exe', '-P', '16', '4', unsigned, aligned], check=True)
        debug = Path.home() / '.android' / 'sanaka' / 'debug.keystore'
        subprocess.run([*signer, 'sign', '--ks', debug, '--ks-pass',
                        'pass:android', '--out', signed, aligned], check=True)
        if certificate(signed) != certificate(base):
            raise ValueError('APK signing certificate changed')
        subprocess.run([sdk / 'zipalign.exe', '-c', '-P', '16', '4', signed], check=True)
        with zipfile.ZipFile(signed) as result:
            if contents(result) != payload or result.testzip():
                raise ValueError('Bad APK payload')
            for name in payload:
                expected = engines[name].read_bytes() if name in engines else original.read(name)
                if result.read(name) != expected:
                    raise ValueError('Unexpected change in ' + name)
        signed.replace(apk)
    print(apk, apk.stat().st_size, hashlib.sha256(apk.read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['train', 'plain', 'pgo', 'dispatch', 'lto', 'tier', 'tierplain', 'tiertrain', 'arm64'])
    parser.add_argument('--apk', action='store_true', help='Sign a separate experimental APK')
    parser.add_argument('--profiles', type=Path, help='Directory with matching train-*.profraw or tiertrain-*.profraw runs')
    options = parser.parse_args()
    if options.apk and options.mode in ('train', 'tiertrain'):
        parser.error('Training binaries are for isolated profiling only')
    if options.profiles:
        if options.mode not in ('pgo', 'tier', 'arm64'):
            parser.error('--profiles requires pgo, arm64 or tier')
        merge_profiles(options.mode, options.profiles)
    prepare(options.mode in ('dispatch', 'lto'))
    compile_cores(options.mode)
    if options.apk:
        package(options.mode)
