"""Score independent Win7 boot runs by response to the Windows key.

Example: python android/vmvga/tests/boot-results.py --test queue --series r3
The Android runner records a directory per fresh overlay, including the actual
engine digest, QMP events, and screen captures. An incomplete series fails.
"""
import argparse
import ast
import re
import statistics
from pathlib import Path


def sample(path, variant):
    def require(ok, why):
        if not ok:
            raise ValueError(f'{path.name}: {why}')

    engine, digest, _ = (path / 'engine.txt').read_text().split(maxsplit=2)
    require(engine == variant and re.fullmatch('[0-9a-f]{64}', digest), 'wrong engine')
    cmd = (path / 'args.txt').read_text().strip()
    machine = cmd[cmd.index('-machine '):].split(' -fw_cfg')[0].strip()
    disk = f'file={path.name}.qcow2,format=qcow2'
    require(disk in machine and '-loadvm' not in cmd and '-incoming' not in cmd,
            'expected an independent disk overlay and a full boot')
    machine = re.sub(r' -L \S+ -bios \S+', '', machine.replace(disk, 'DISK'))
    if engine != 'limbo':
        require('name=opt/sanaka/hold,string=5' in cmd, 'wrong BIOS duration')
        stderr = (path / 'stderr.txt').read_text(encoding='utf8', errors='replace')
        require(re.search(r'prefetch bytes=\d+ files=\d+ replay=0\b', stderr), 'not first boot')
    log = (path / 'events.txt').read_text(encoding='utf8')
    require(' fail ' not in log and log.rstrip().endswith(' exit 0'), 'incomplete boot')
    times = []
    pos = 0
    for event in ['recovery', 'candidate desktop', 'Win key', 'candidate menu']:
        match = re.search(r'(?m)^([0-9.]+) ' + event + r'\b(?: ([0-9.]+))?', log[pos:])
        require(match, f'missing {event}')
        times.append(float(match[2] or match[1]))
        pos += match.end()
    require(times == sorted(times), 'events out of order')
    frame = re.search(rf'(?m)^(\d+) {re.escape(str(times[-1]))} 800 600 ', log)
    require(frame and (path / f'{int(frame[1]):04}.jpg').is_file(), 'missing menu frame')
    devices = ast.literal_eval(log.split(' stats ', 1)[1].splitlines()[0])['return']
    diskstats = next(d['stats'] for d in devices if d.get('device') == 'drive0')
    require(not any(diskstats.get(k, 0) for k in ('failed_rd_operations', 'failed_wr_operations',
            'failed_flush_operations')), 'guest disk error')
    return digest, machine, times[-1], diskstats['rd_total_time_ns'] / 1e9, times[1]


def compare(root, series, test, exclude=(), awake=False):
    machine = set()
    results, desktops = {}, {}
    digests = set()
    for variant, stem in [('release', 'sanaka_' + series + 'stock'),
                          ('limbo', 'limbo_' + series + 'limbo'),
                          (test, 'sanaka_' + series + test)]:
        paths = sorted(p for p in root.iterdir() if re.fullmatch(re.escape(stem) + r'\d+', p.name))
        data = []
        for p in paths:
            if p.name in exclude:
                log = (p / 'events.txt').read_text(encoding='utf8')
                if 'candidate menu' in log or not re.search(r' fail .*TimeoutExpired.*adb', log):
                    raise ValueError(f'{p.name}: can only exclude an interrupted ADB capture')
                print(f'Excluded interrupted capture: {p.name}')
                continue
            if awake:
                state = (p/'conditions.txt').read_text()
                power = (p/'power.txt').read_text().splitlines()
                if (state.count('mWakefulness=Awake') != 2 or len(power) < 3 or
                        any('mWakefulness=Awake' not in observation for observation in power)):
                    raise ValueError(f'{p.name}: display not consistently awake')
            data.append(sample(p, variant))
        if len(data) < 3 or len({row[0] for row in data}) != 1:
            raise ValueError(f'{variant}: need at least three boots of the same binary')
        digests.add(data[0][0])
        machine.update(row[1] for row in data)
        values = [row[2] for row in data]
        results[variant] = statistics.median(values)
        desktops[variant] = statistics.median(row[4] for row in data)
        print(f'{variant} {values} desktop={desktops[variant]:.3f}s menu={results[variant]:.3f}s '
              f'median cumulative read time={statistics.median(row[3] for row in data):.3f}s')
    if len(digests) != 3 or len(machine) != 1:
        raise ValueError('Expected three different engines with identical hardware')
    saved = results['release'] - results[test]
    speed = results['limbo'] / results[test] - 1
    print(f'Saved {saved:.3f}s vs release. Speed vs Limbo {speed:+.2%}. '
          f'Time reduction vs Limbo {1-results[test]/results["limbo"]:.2%}.')
    worst = max(values)
    print(f'Experimental range {min(values):.3f}..{worst:.3f}s. '
          f'Under 60s: {sum(t < 60 for t in values)}/{len(values)}. '
          f'Worst vs Limbo median {results["limbo"]/worst-1:+.2%}.')
    print(f'Desktop only: saved {desktops["release"]-desktops[test]:.3f}s vs release, '
          f'speed vs Limbo {desktops["limbo"]/desktops[test]-1:+.2%}')
    return results[test] < 58 and worst < 60 and speed >= .5


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[3]/'release/tcg-lab')
    cli.add_argument('--series', default='r3')
    cli.add_argument('--test', required=True)
    cli.add_argument('--awake', action='store_true')
    cli.add_argument('--exclude', action='append', default=[], help='Named incomplete ADB capture')
    args = cli.parse_args()
    raise SystemExit(0 if compare(args.root, args.series, args.test, args.exclude, args.awake) else 1)
