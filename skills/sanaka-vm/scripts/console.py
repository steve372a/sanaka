"""Local, opt-in Sanaka guest console. JSON Lines in/out, no host shell."""
import argparse
import getpass
import io
import json
import sys
import time
from pathlib import Path

SHIFT = dict(zip('~!@#$%^&*()_+{}|:"<>?', '`1234567890-=[]\\;\',./'))
KEYS = set('ctrl shift alt super esc tab enter bsp del space home end pgup pgdn left right up down minus'.split())
KEYS.update(f'f{i}' for i in range(1, 13))


def text_keys(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 512 or not value.isascii() or not value.isprintable():
        raise ValueError('Expected 1 to 512 printable US keyboard characters')
    for ch in value:
        base = SHIFT.get(ch, ch.lower())
        key = {'-': 'minus', ' ': 'space'}.get(base, base)
        yield ('shift-' if ch in SHIFT or ch.isupper() else '') + key


def number(value, upper):
    if type(value) is not int or not 0 <= value < upper:
        raise ValueError(f'Expected integer in 0..{upper-1}')
    return value


class Console:
    def __init__(self, client, *, control=False, allow_run=False):
        self.client = client
        self.control = control
        self.allow_run = allow_run
        self.size = None

    def capture(self):
        from PIL import Image
        buf = io.BytesIO()
        self.client.captureScreen(buf, format='PNG')
        with Image.open(buf) as image:
            self.size = image.size
        return buf.getvalue()

    def perform(self, action):
        if not isinstance(action, dict):
            raise ValueError('Expected an action object')
        op = action.get('op')
        fields = {'shot': set(), 'key': {'keys'}, 'text': {'text'}, 'move': {'x', 'y'},
                  'click': {'x', 'y', 'button'}, 'wait': {'ms'}, 'win-run': {'line'}}
        if op not in fields or set(action) - fields[op] - {'op'}:
            raise ValueError('Unknown action or field')
        if op == 'shot':
            return self.capture()
        if op == 'wait':
            time.sleep(number(action.get('ms'), 10001) / 1000)
            return
        if not self.control:
            raise PermissionError('Guest input requires --control')
        if op == 'key':
            keys = action.get('keys')
            if not isinstance(keys, list) or not 1 <= len(keys) <= 5 or not all(
                    isinstance(k, str) and (k in KEYS or (len(k) == 1 and k in 'abcdefghijklmnopqrstuvwxyz0123456789'))
                    for k in keys):
                raise ValueError('Invalid key chord')
            self.client.keyPress('-'.join(keys))
        elif op in ('text', 'win-run'):
            run = op == 'win-run'
            if run and not self.allow_run:
                raise PermissionError('Run shortcut requires --allow-run')
            keys = list(text_keys(action.get('line' if run else 'text')))
            if run:
                if len(keys) > 255:
                    raise ValueError('Windows Run accepts at most 255 characters here')
                self.client.keyPress('super-r')
                time.sleep(1.6)
                self.client.keyPress('ctrl-a')
            for key in keys:
                self.client.keyPress(key)
                time.sleep(.035)
            if run:
                self.client.keyPress('enter')
        else:
            if not self.size:
                self.capture()
            x, y = (number(action.get(k), n) for k, n in zip(('x', 'y'), self.size))
            button = {'left': 1, 'middle': 2, 'right': 3}.get(action.get('button', 'left'))
            if not button:
                raise ValueError('Invalid mouse button')
            self.client.mouseMove(x, y)
            if op == 'click':
                self.client.mousePress(button)


def serve(console, source, out, folder):
    for seq, line in enumerate(source, 1):
        try:
            if len(line) > 8192:
                raise ValueError('Action too long')
            action = json.loads(line)
            image = console.perform(action)
            result = {'seq': seq, 'ok': True, 'op': action['op']}
            if image is not None:
                import tempfile
                with tempfile.NamedTemporaryFile(dir=folder, prefix='sanaka-', suffix='.png', delete=False) as f:
                    f.write(image)
                result.update(file=f.name, size=console.size)
            elif action['op'] != 'wait':
                result['status'] = 'sent'
        except Exception as exc:
            # Stop the batch on the first failure. Never echo commands or credentials.
            msg = str(exc) if type(exc) in (ValueError, PermissionError) else type(exc).__name__
            print(json.dumps({'seq': seq, 'ok': False, 'error': msg}), file=out, flush=True)
            return 1
        print(json.dumps(result), file=out, flush=True)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--output', type=Path, default=Path.cwd())
    parser.add_argument('--control', action='store_true')
    parser.add_argument('--allow-run', action='store_true')
    parser.add_argument('--prompt-password', action='store_true')
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535 or not args.output.is_dir():
        parser.error('Choose the configured Sanaka port and an existing output directory')
    if args.allow_run and not args.control:
        parser.error('--allow-run requires --control')
    from vncdotool import api
    password = getpass.getpass('VNC password: ') if args.prompt_password else None
    try:
        with api.connect(f'127.0.0.1::{args.port}', password=password, timeout=8) as client:
            console = Console(client, control=args.control, allow_run=args.allow_run)
            return serve(console, sys.stdin, sys.stdout, args.output.resolve())
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': type(exc).__name__}), flush=True)
        return 1
    finally:
        api.shutdown()


if __name__ == '__main__':
    sys.exit(main())
