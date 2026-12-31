import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import apk_signing as signing


class SigningTests(unittest.TestCase):
    def test_key_must_exist_outside_build_and_release_folders(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {}, clear=False):
            root = Path(tmp).resolve()
            build = root / 'output'
            os.environ.pop('SANAKA_ANDROID_KEYSTORE', None)
            with self.assertRaises(ValueError):
                signing.release_key(build)
            for folder in (build, root / 'Release' / 'android'):
                folder.mkdir(parents=True)
                file = folder / 'example.p12'
                file.touch()
                os.environ['SANAKA_ANDROID_KEYSTORE'] = str(file)
                with self.assertRaises(ValueError):
                    signing.release_key(build)
            file = root / 'missing.p12'
            os.environ['SANAKA_ANDROID_KEYSTORE'] = str(file)
            with self.assertRaises(FileNotFoundError):
                signing.release_key(build)
            self.assertFalse(file.exists())

    def test_wrong_or_multiple_signers_do_not_replace_previous_apk(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / 'out.apk'
            apk.write_bytes(b'previous')
            def fake_sign(args, check):
                Path(args[-2]).write_bytes(b'candidate')
            for keys in ([], [signing.LEGACY], [signing.CURRENT, signing.LEGACY]):
                details = ''.join(f'Signer #{i} certificate SHA-256 digest: {k}\n'
                                  for i, k in enumerate(keys, 1))
                with patch.object(signing.subprocess, 'run', side_effect=fake_sign), \
                        patch.object(signing.subprocess, 'check_output', return_value=details):
                    with self.assertRaises(ValueError):
                        signing.sign_release(['signer'], 'dummy', 'input', apk)
                self.assertEqual(apk.read_bytes(), b'previous')

    def test_debug_and_emulator_keys_are_separate(self):
        self.assertNotEqual(signing.debug_key(), signing.debug_key(True))
        self.assertNotIn('release', signing.debug_key().parts)


if __name__ == '__main__':
    unittest.main()
