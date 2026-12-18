"""Build a Windows PGO trainer, then use the same GCC hot objects with LTO."""
import argparse
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument('mode',choices=['train','use'])
parser.add_argument('--build',type=Path,required=True)
args = parser.parse_args()
build = args.build.resolve()
lines = (build/'build.ninja').read_text('utf8').splitlines()
entries = {line.split()[1].rstrip(':'): i for i,line in enumerate(lines) if line.startswith('build ')}
link = entries['qemu-system-x86_64.exe']
objects = lines[link].split(': c_LINKER_RSP ')[1].split(' |')[0].split()
hot = {'accel/tcg/cpu-exec.c','accel/tcg/cputlb.c','accel/tcg/translator.c',
       'accel/tcg/translate-all.c','accel/tcg/tb-maint.c','tcg/tcg.c','tcg/optimize.c',
       'tcg/tcg-op.c','tcg/tcg-op-gvec.c','target/i386/tcg/translate.c',
       'target/i386/tcg/fpu_helper.c','fpu/softfloat.c'}
train = args.mode == 'train'
flags = '-O3 -fprofile-generate -fprofile-update=atomic' if train else (
    '-O3 -fprofile-use -fprofile-correction -Werror=missing-profile -Werror=coverage-mismatch -flto=auto')
rules = ['rule cc',' command = cc -m64 $args -MD -MF $out.d -c $in -o $out',
         ' depfile = $out.d',' deps = gcc','rule ld',' command = cc -m64 @$out.rsp',
         ' rspfile = $out.rsp',' rspfile_content = -o $out $in $args']
for i, obj in enumerate(objects):
    j = entries.get(obj)
    if j is None or ': c_COMPILER ' not in lines[j]:
        continue
    path = lines[j].split(': c_COMPILER ')[1].split()[0]
    key = next((x for x in hot if path.endswith('/'+x)),None)
    if not key:
        continue
    hot.remove(key)
    target = 'sanaka-pgo/'+obj.split('/')[-1]
    objects[i] = target
    profile = '' if train else ' | ' + target.removesuffix('.obj')+'.gcda'
    rules.extend([f'build {target}: cc {path}{profile}', ' args = '+lines[j+3].split(' ARGS = ')[1]+' '+flags])
if hot:
    raise RuntimeError(f'Missing objects: {hot}')
exe = 'sanaka-train.exe' if train else 'sanaka-pgo.exe'
rules.extend([f'build {exe}: ld '+ ' '.join(objects),
              ' args = '+lines[link+1].split(' LINK_ARGS = ')[1]+' '+flags])
(build/'sanaka-pgo.ninja').write_text('\n'.join(rules)+'\n',encoding='utf8')
subprocess.run(['ninja','-f','sanaka-pgo.ninja','-j8',exe],cwd=build,check=True)
