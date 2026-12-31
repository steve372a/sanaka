"""Android release signing is opt-in. Never generate a replacement release key."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

CURRENT = '943841adc4ea620633076bf3c1bee060bb937387c76ffa00c09a0f145bbdcc79'
LEGACY = '16fde06b84c90adc1768a597bc88c42efe6b2f5138036e04bf29aed2804721ba'


def debug_key(emulator=False):
    return Path.home() / '.android' / 'sanaka' / ('emulator.keystore' if emulator else 'debug.keystore')


def release_key(build_dir):
    path = os.environ.get('SANAKA_ANDROID_KEYSTORE')
    if not path or not Path(path).is_absolute():
        raise ValueError('Set SANAKA_ANDROID_KEYSTORE to an external, absolute keystore path')
    key = Path(path).resolve(strict=True)
    if not key.is_file() or any(part.lower() == 'release' for part in key.parts) or any(
            folder in key.parents for folder in (Path(__file__).resolve().parents[1], build_dir.resolve())):
        raise ValueError('Keep the release key outside the repository and build directories')
    return key


def sign_release(signer, key, aligned, apk, *, legacy=False):
    # apksigner reads the password from stdin or its terminal, never from arguments.
    expected = LEGACY if legacy else CURRENT
    with tempfile.TemporaryDirectory(dir=apk.parent) as tmp:
        candidate = Path(tmp) / 'signed.apk'
        subprocess.run([*signer, 'sign', '--ks', key, '--v4-signing-enabled', 'false',
                        '--out', candidate, aligned], check=True)
        details = subprocess.check_output([*signer, 'verify', '--print-certs', candidate], encoding='utf8')
        fingerprints = re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)$', details, re.M)
        if fingerprints != [expected]:
            raise ValueError('Unexpected Android release signing certificate')
        # Windows can briefly keep a just-verified APK open for scanning.
        for attempt in range(11):
            try:
                candidate.replace(apk)
                break
            except PermissionError as exc:
                if getattr(exc, 'winerror', None) != 32 or attempt == 10:
                    raise
                time.sleep(0.5)
        apk.with_suffix('.apk.idsig').unlink(missing_ok=True)
