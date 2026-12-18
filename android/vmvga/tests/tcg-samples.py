"""Resolve TCG_PC samples using the matching unstripped Android lab engine."""
import argparse
import bisect
from collections import Counter
import hashlib
from pathlib import Path
import subprocess

release = Path(__file__).resolve().parents[3] / 'release'
lab = release / 'tcg-lab'
cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument('run', type=Path)
cli.add_argument('--nm', type=Path, default=release / 'android3d/android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-nm.exe')
args = cli.parse_args()
variant, digest, _ = (args.run / 'engine.txt').read_text().split(maxsplit=2)
if hashlib.sha256((lab / variant / 'libqemu-system-x86_64.so').read_bytes()).hexdigest() != digest:
    cli.error('Engine has changed since collection')
nm = subprocess.check_output([args.nm, '-n', '-S', '--defined-only', lab/variant/'arm64/x86_64'], text=True)
symbols = [(int(a, 16), int(size, 16), name) for line in nm.splitlines()
           if len(cols := line.split(maxsplit=3)) == 4
           for a, size, kind, name in [cols] if kind.lower() == 't' and int(size, 16)]
starts = [s[0] for s in symbols]
counts, cpus = Counter(), Counter()
for line in (args.run / 'stderr.txt').read_text(errors='replace').splitlines():
    if not line.startswith('TCG_PC '):
        continue
    _, cpu, *pcs = line.split()
    cpus[cpu] += len(pcs)
    for pc in pcs:
        offset = int(pc, 16)
        idx = bisect.bisect_right(starts, offset) - 1
        a, size, name = symbols[idx]
        counts[name if idx >= 0 and offset < a + size else 'JIT or external library'] += 1
if not counts:
    cli.error('No samples')
print('Samples per vCPU', dict(cpus))
for name, hits in counts.most_common(25):
    print(f'{hits / sum(cpus.values()):6.2%} {hits:6} {name}')
