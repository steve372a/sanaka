"""Run an interleaved Sanaka/Limbo Android engine comparison on a prepared lab device.

Example: python android/vmvga/tests/boot-race.py --test frame --series r4 \
    --desktop win7-desktop.jpg --disk-sha256 DIGEST

Requires adb -d, Pillow, numpy, the two APKs, the lab's extracted bios/, sanaka/,
limbo/ and limbo-run on the phone, and a private, read-only copy win.qcow2.
Never boots the original disk directly. Each trial gets a new disposable overlay.
The reference image is the 800x600 Win7 desktop of the same guest after login.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import queue
import re
import runpy
import subprocess as sp
import threading
import time
import zipfile

import numpy as np
from PIL import Image

release = Path(__file__).resolve().parents[3] / 'release'
lab = release / 'tcg-lab'
adb = ['adb', '-d']
core = 'libqemu-system-x86_64.so'


def shell(command, timeout=30):
    return sp.check_output(adb + ['shell', '-T', f'cd {remote} && {command}'],
                           text=True, timeout=timeout).strip()


def push(local, name):
    sp.run(adb + ['push', str(local), f'{remote}/{name}'], check=True, timeout=60)


def verify_file(name, expected):
    if shell('sha256sum ' + name, 240).split()[0] != expected:
        raise RuntimeError(f'Device digest mismatch for {name}')


def verify_apk(apk, engine, bios, rom, asset_dir):
    with zipfile.ZipFile(apk) as z:
        for entry, path in [(f'lib/arm64-v8a/{core}', engine),
                            (f'assets/{asset_dir}/{rom}', f'{bios}/{rom}'),
                            (f'assets/{asset_dir}/vgabios-stdvga.bin', f'{bios}/vgabios-stdvga.bin')]:
            verify_file(path, hashlib.sha256(z.read(entry)).hexdigest())


def run(variant, index, reference):
    limbo = variant == 'limbo'
    prefix = 'limbo' if limbo else 'sanaka'
    name = prefix + '_' + args.series + ('stock' if variant == 'release' else variant) + str(index)
    folder = lab / name
    disk, screen = name + '.qcow2', name + '.ppm'
    lib = f'{prefix}/{core}' if variant in ('limbo', 'release') else 'engine_' + variant
    digest = shell('sha256sum ' + lib).split()[0]
    if args.resume and folder.exists():
        validate = runpy.run_path(str(Path(__file__).with_name('boot-results.py')))['sample']
        if (validate(folder, variant)[0] != digest or
                (folder/'base.sha256').read_text().strip() != args.disk_sha256):
            raise ValueError(f'{name}: disk or engine changed')
        print('Reusing verified completed run', name, flush=True)
        return
    state = shell('dumpsys power | grep mWakefulness=; dumpsys battery | grep temperature')
    if args.awake and 'mWakefulness=Awake' not in state:
        raise RuntimeError('Display is asleep. No new trial was started.')
    if int(state.split()[-1]) >= 400:
        raise RuntimeError('Battery temperature limit reached')
    if remote in sp.check_output(adb + ['shell', 'ps -A -o PID,ARGS'], text=True):
        raise RuntimeError('A previous lab engine is still running')
    shell(f'test ! -e {disk} && test ! -e {screen} && test ! -e {name}.learn')
    folder.mkdir(exist_ok=False)
    (folder/'base.sha256').write_text(args.disk_sha256 + '\n')
    (folder/'conditions.txt').write_text(state + '\n')
    sp.run([args.img, 'create', '-f', 'qcow2', '-u', '-o',
            'backing_file=win.qcow2,backing_fmt=qcow2', folder/disk, str(size)], check=True)
    push(folder/disk, disk)
    exe = 'limbo-run' if limbo else lib
    (folder/'engine.txt').write_text(f'{variant} {digest} {lib}')
    rom = 'limbo/bios-256k.bin' if limbo else 'bios/bios-sanaka-chn.bin'
    hints = '' if limbo else f'SANAKA_BOOT_LOG=1 SANAKA_BOOT_MS=5000 SANAKA_BOOT_FILE=$PWD/{name}.learn '
    cmd = (f'cd {remote} && export PWD TMPDIR=$PWD HOME=$PWD LD_LIBRARY_PATH=$PWD/{prefix} '
           f'{hints}&& echo START && exec timeout 190 ./{exe} -machine q35 -accel tcg,thread=multi '
           f'-smp 2 -cpu qemu64 -m 2048 -L $PWD/{rom.split("/")[0]} -bios $PWD/{rom} '
           '-display none -qmp stdio -vga std -nic none -serial none -no-reboot -rtc base=localtime '
           f'-boot order=c -drive if=none,id=drive0,file={disk},format=qcow2 '
           '-device mptsas1068,id=scsi0 -device scsi-hd,drive=drive0,bus=scsi0.0 -usb -device usb-tablet')
    if not limbo:
        cmd += ' -fw_cfg name=opt/sanaka/hold,string=5'
    (folder/'args.txt').write_text(cmd)
    with (folder/'events.txt').open('w', encoding='utf8') as log, (folder/'stderr.txt').open('wb') as err:
        proc = sp.Popen(adb + ['shell', '-T', cmd], stdout=sp.PIPE, stdin=sp.PIPE, stderr=err)
        messages = queue.Queue()

        def reader():
            for line in proc.stdout:
                messages.put(line)
            messages.put(b'')

        def now():
            return round(time.monotonic() - start, 3)

        def note(*fields):
            print(now(), *fields, file=log, flush=True)
            if fields[0] not in ('stats', 'jit'):
                print(name, now(), *fields, flush=True)

        def rpc(action=None, **kw):
            if action:
                proc.stdin.write(json.dumps(dict(execute=action, arguments=kw)).encode() + b'\n')
                proc.stdin.flush()
            while True:
                line = messages.get(timeout=12)
                if not line:
                    raise EOFError('QMP closed')
                if line.startswith(b'{'):
                    packet = json.loads(line)
                    if 'error' in packet:
                        raise RuntimeError(packet['error'])
                    if 'event' not in packet:
                        return packet

        threading.Thread(target=reader, daemon=True).start()
        start = time.monotonic()
        try:
            if messages.get(timeout=10).strip() != b'START':
                raise RuntimeError('Missing engine launch marker')
            start = time.monotonic()
            note(rpc())
            rpc('qmp_capabilities')
            recovered = desktop = menu = False
            last = trigger = 0
            for i in range(180):
                if now() > 170:
                    break
                if args.awake and i and i % 10 == 0:
                    with (folder/'power.txt').open('a') as power:
                        print(now(), shell('dumpsys power | grep mWakefulness='), file=power)
                time.sleep(max(0, last + (0.5 if i < 7 else 1) - now()))
                last = now()
                rpc('screendump', filename=f'{remote}/{screen}')
                stamp = now()
                try:
                    raw = sp.check_output(adb + ['exec-out', 'cat', f'{remote}/{screen}'], timeout=8)
                except sp.TimeoutExpired:
                    # The previous screenshot may be stale. Never backdate a
                    # menu response to a frame captured before the interruption.
                    note('capture timeout', stamp)
                    if trigger or desktop:
                        raise
                    continue
                im = Image.open(io.BytesIO(raw))
                a = np.asarray(im.resize((320, 240))).astype('i')
                blue = ((a[:,:,2] > 130) & (a[:,:,2]-a[:,:,0] > 55) & (a[:,:,1] > 60)).mean()
                black = (a.max(2) < 36).mean()
                edge = abs(a[-17:-10] - a[-7:]).mean()
                print(i, stamp, *im.size, blue, edge, a[-7:,:23].std(), black, file=log, flush=True)
                if not recovered and im.size == (1024, 768) and edge > 125 and .8 < black < .91:
                    rpc('send-key', keys=[dict(type='qcode', data='ret')])
                    note('recovery', stamp)
                    recovered = True
                if not trigger and stamp > 10 and im.size == (800, 600) and abs(a[5:31,3:27]-reference).mean() < 12:
                    if not desktop:
                        note('candidate desktop', stamp)
                        desktop = True
                    rpc('send-key', keys=[dict(type='qcode', data='meta_l')])
                    note('Win key')
                    old, trigger = a, stamp
                if trigger and stamp - trigger > .35:
                    change = abs(a[86:220,:86] - old[86:220,:86]).mean()
                    if not menu and change > 26 and blue > .25:
                        note('candidate menu', stamp, change)
                        menu = True
                    if not menu and stamp - trigger >= 9:
                        trigger = 0
                im.thumbnail((800, 600))
                im.save(folder/f'{i:04}.jpg', quality=88)
                if menu and stamp - trigger > 2.3:
                    note('stats', rpc('query-blockstats'))
                    note('jit', rpc('human-monitor-command', **{'command-line':'info jit'}))
                    break
            if not menu:
                raise TimeoutError('No responsive Start menu')
        except Exception as exc:
            note('fail', repr(exc))
            raise
        finally:
            try:
                rpc('quit')
            finally:
                proc.stdin.close()
                note('exit', proc.wait(timeout=12))
    if proc.returncode:
        raise RuntimeError('Engine failed')
    with (folder/'conditions.txt').open('a') as f:
        print(shell('dumpsys power | grep mWakefulness=; dumpsys battery | grep temperature'), file=f)
    shell(f'rm -f -- {disk} {screen} {name}.learn')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--series', required=True)
    cli.add_argument('--test', required=True)
    cli.add_argument('--desktop', required=True, type=Path)
    cli.add_argument('--disk-sha256', required=True)
    cli.add_argument('--size', type=int, default=60 * 1024**3)
    cli.add_argument('--img', type=Path, default=release/'qemu/win/bin/qemu-img.exe')
    cli.add_argument('--sanaka', type=Path, default=release/'android/Sanaka-arm64.apk')
    cli.add_argument('--limbo', type=Path, default=release/'limbo-bench/Limbo-official.apk')
    cli.add_argument('--deadline', type=float, help='Unix timestamp to stop before')
    cli.add_argument('--resume', action='store_true', help='Reuse validated complete trials only')
    cli.add_argument('--awake', action='store_true', help='Require interactive starts and record display state')
    args = cli.parse_args()
    remote = (lab/'device.txt').read_text().strip()
    if (not re.fullmatch('/data/local/tmp/snk_tcg_[a-f0-9]{12}', remote) or
            not re.fullmatch('[a-z][a-z0-9]*', args.series) or not re.fullmatch('[a-z]+', args.test) or
            args.test in ('release', 'stock', 'limbo', 'sample') or args.size <= 0):
        cli.error('Invalid lab path, series, engine or size')
    size = args.size
    ref = np.asarray(Image.open(args.desktop).convert('RGB').resize((320, 240))).astype('i')[5:31,3:27]
    if (shell('pwd -P') != remote or shell('stat -c %a win.qcow2') != '400' or
            shell('realpath win.qcow2') != remote + '/win.qcow2'):
        cli.error('Expected private read-only base')
    if args.deadline and time.time() + 460 > args.deadline:
        raise SystemExit('Stopping before deadline')
    print('Checking read-only base image and both APK payloads', flush=True)
    verify_file('win.qcow2', args.disk_sha256)
    verify_apk(args.sanaka, 'sanaka/'+core, 'bios', 'bios-sanaka-chn.bin', 'bios')
    verify_apk(args.limbo, 'limbo/'+core, 'limbo', 'bios-256k.bin', 'roms')
    engine = lab/args.test/core
    push(engine, 'engine_' + args.test)
    verify_file('engine_' + args.test, hashlib.sha256(engine.read_bytes()).hexdigest())
    shell('chmod 700 engine_' + args.test)
    print('Verified. Starting balanced rounds', flush=True)
    order = ['release', args.test, 'limbo']
    for i in range(3):
        for trial in order[i:] + order[:i]:
            if args.deadline and time.time() + 220 > args.deadline:
                raise SystemExit('Stopping before deadline')
            run(trial, i + 1, ref)
