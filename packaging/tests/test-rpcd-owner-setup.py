#!/usr/bin/env python3
"""Offline tests execute the shipped rpcd plugin with sandboxed router commands."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

PLUGIN = Path(__file__).resolve().parents[2] / 'openwrt/rpcd/tollgate'


class OwnerSetupTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='tg-owner-', dir=os.environ.get('TMPDIR'))
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        self.env = dict(os.environ, PATH=f'{self.bin}:{os.environ["PATH"]}',
                        TOLLGATE_SHADOW_FILE=str(self.root / 'shadow'),
                        ADMIN_PROVISIONAL_MARKER=str(self.root / 'admin'),
                        PRIVATE_WIFI_PROVISIONAL_MARKER=str(self.root / 'wifi'),
                        TEST_ROOT=str(self.root))
        (self.root / 'shadow').write_text('root:existinghash:0:0:0:0:::')
        (self.root / 'admin').touch()
        (self.root / 'jshn').write_text('''json_init() { : > "$TEST_ROOT/out"; }
json_add_boolean() { echo "$1=$2" >> "$TEST_ROOT/out"; }
json_add_string() { echo "$1=$2" >> "$TEST_ROOT/out"; }
json_dump() { cat "$TEST_ROOT/out"; }
''')
        (self.root / 'plugin').write_text(PLUGIN.read_text().replace(
            '. /usr/share/libubox/jshn.sh', f'. {self.root}/jshn'))
        self.stub('jsonfilter', '''#!/usr/bin/env python3
import json, sys
try:
    data = json.load(sys.stdin)
    for key in sys.argv[2].removeprefix('@.').split('.'):
        data = data[key]
    print(str(data).lower() if isinstance(data, bool) else data)
except (ValueError, KeyError, TypeError):
    pass
''')
        self.stub('tollgate', '''#!/bin/sh
case "$*" in
  '--json config get')
    case "$OWNER_MODE" in
      old) echo '{"success":true,"data":{}}' ;;
      *) echo "{\\"success\\":true,\\"data\\":{\\"owner_lightning_set\\":$(test -f "$TEST_ROOT/saved" && echo true || echo false)}}" ;;
    esac ;;
  *)
    case "$OWNER_MODE" in
      refuse) echo '{"success":false}'; exit 0 ;;
      empty) exit 0 ;;
      stale) echo '{"success":true}'; exit 0 ;;
      *) touch "$TEST_ROOT/saved"; echo '{"success":true}' ;;
    esac ;;
esac
''')
        self.stub('passwd', '''#!/bin/sh
echo passwd >> "$TEST_ROOT/actions"
cat >/dev/null
if [ "${PASSWD_RC:-0}" != 0 ]; then exit "$PASSWD_RC"; fi
printf 'root:changedhash:0:0:0:0:::' > "$TOLLGATE_SHADOW_FILE"
''')
        self.stub('uci', '''#!/bin/sh
echo uci >> "$TEST_ROOT/actions"
exit "${UCI_RC:-0}"
''')
        self.stub('ubus', '#!/bin/sh\nexit 0\n')
        self.env['OWNER_MODE'] = 'ok'

    def stub(self, name, content):
        path = self.bin / name
        path.write_text(content)
        path.chmod(0o755)

    def call(self, method='admin_credential_setup', **params):
        payload = dict(password='chosen-password', password2='chosen-password',
                       owner_lightning_address='owner@wallet.example')
        payload.update(params)
        return subprocess.run(['sh', str(self.root / 'plugin'), 'call', method],
                              input=json.dumps(payload), text=True, env=self.env,
                              capture_output=True, check=True).stdout

    def test_owner_refusal_empty_and_stale_change_no_credentials(self):
        for mode in ['refuse', 'empty', 'stale']:
            with self.subTest(mode=mode):
                self.env['OWNER_MODE'] = mode
                self.assertIn('success=0', self.call())
                self.assertFalse((self.root / 'actions').exists())
                self.assertTrue((self.root / 'admin').exists())

    def test_failed_password_does_not_claim_existing_hash_as_success(self):
        self.env['PASSWD_RC'] = '1'
        self.assertIn('error=password-not-applied', self.call())
        self.assertTrue((self.root / 'admin').exists())

    def test_required_wifi_rejected_before_owner_or_password_changes(self):
        (self.root / 'wifi').touch()
        self.assertIn('error=invalid-wifi-passphrase', self.call())
        self.assertFalse((self.root / 'saved').exists())
        self.assertFalse((self.root / 'actions').exists())

    def test_failed_wifi_keeps_both_markers(self):
        (self.root / 'wifi').touch()
        self.env['UCI_RC'] = '1'
        self.assertIn('error=wifi-not-applied', self.call(wifi_passphrase='chosen-wifi-key'))
        self.assertTrue((self.root / 'wifi').exists())
        self.assertTrue((self.root / 'admin').exists())

    def test_success_and_replay_guard(self):
        self.assertIn('success=1', self.call())
        self.assertFalse((self.root / 'admin').exists())
        self.assertIn('error=not-provisional', self.call())
        self.assertEqual((self.root / 'actions').read_text(), 'passwd\n')

    def test_preauth_fact_never_contains_address_and_omits_unsupported(self):
        self.assertIn('owner_lightning_set=0', self.call('auth_status'))
        (self.root / 'saved').touch()
        status = self.call('auth_status')
        self.assertIn('owner_lightning_set=1', status)
        self.assertNotIn('owner@', status)
        self.env['OWNER_MODE'] = 'old'
        self.assertNotIn('owner_lightning_set', self.call('auth_status'))


if __name__ == '__main__':
    unittest.main()
