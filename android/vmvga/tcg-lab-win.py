"""Relink only the Windows system TCG object in a separate lab executable."""
import argparse
from pathlib import Path
import runpy
import shutil
import subprocess


def build_variant(build, variant):
    lab = runpy.run_path(str(Path(__file__).with_name('tcg-lab.py')))
    lines = (build / 'build.ninja').read_text('utf8').splitlines()
    entries = {line.split()[1].rstrip(':'): i for i, line in enumerate(lines)
               if line.startswith('build ')}
    link = entries['qemu-system-x86_64.exe']
    objects = lines[link].split(': c_LINKER_RSP ')[1].split(' |')[0].split()
    prefix = 'tcg-lab-' + variant
    (build / prefix).mkdir(exist_ok=True)
    exe = prefix + '.exe'
    rules = ['rule cc', ' command = cc -m64 $args -MD -MF $out.d -c $in -o $out',
             ' depfile = $out.d', ' deps = gcc', 'rule ld', ' command = cc -m64 @$out.rsp',
             ' rspfile = $out.rsp', ' rspfile_content = -o $out $in $args']
    files = ['tcg/tcg.c']
    keyed = variant in ('epoch', 'fetch')
    if keyed or variant in ('jump', 'both'):
        files.extend(['accel/tcg/cpu-exec.c', 'target/i386/tcg/translate.c'])
    if keyed:
        files.extend(['accel/tcg/cputlb.c', 'accel/tcg/tb-maint.c', 'accel/tcg/translate-all.c'])
    for filename in files:
        suffix = '/' + filename.replace('/', '_') + '.obj'
        i, = [n for n, obj in enumerate(objects) if obj.endswith(suffix)]
        rule = entries[objects[i]]
        src = Path(lines[rule].split(': c_COMPILER ')[1].split()[0])
        text = (build / src).read_text('utf8')
        if filename == 'tcg/tcg.c' and variant in ('const', 'live', 'fast', 'both'):
            text = lab['optimize_ir'](text, variant != 'live', variant != 'const', exitreq=False)
        staged = build / prefix / src.name
        staged.write_text(text, encoding='utf8', newline='\n')
        objects[i] = prefix + suffix
        flags = lines[rule+3].split(' ARGS = ')[1]
        if keyed and filename == 'accel/tcg/cpu-exec.c':
            for name in ('tb-jmp-cache.h', 'tb-hash.h'):
                shutil.copyfile((build / src).with_name(name), build / prefix / name)
        rules.extend([f'build {objects[i]}: cc {prefix}/{src.name}',
                      ' args = ' + flags + ' -iquote ' + src.parent.as_posix()])
        if filename == 'target/i386/tcg/translate.c':
            lab['specialize_dispatch'](build / prefix / 'cpu-exec.c', staged,
                                       (build / src).with_name('tcg-cpu.c'),
                                       'tb-hash.h' if keyed else 'accel/tcg/tb-hash.h')
    if keyed:
        lab['lazy_flush'](build / prefix, build / prefix / 'translate.c')
        if variant == 'fetch':
            lab['fast_fetch'](build / prefix)
    rules.extend([f'build {exe}: ld ' + ' '.join(objects),
                  ' args = ' + lines[link+1].split(' LINK_ARGS = ')[1]])
    ninja = prefix + '.ninja'
    (build / ninja).write_text('\n'.join(rules)+'\n', encoding='utf8')
    subprocess.run(['ninja', '-f', ninja, exe], cwd=build, check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('variant', choices=['base', 'fast', 'const', 'live', 'jump', 'both', 'epoch', 'fetch'])
    parser.add_argument('--build', type=Path, default=Path('release/aero-build/perf'))
    args = parser.parse_args()
    build_variant(args.build.resolve(), args.variant)
