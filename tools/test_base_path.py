import tempfile
import unittest
from pathlib import Path
from base_path import ROOT, stage, validate


class MountTests(unittest.TestCase):
    def test_reject_ambiguous_path(self):
        for bad in ('/', 'auth', '//host', '/a/', '/../x', '/a.b', '/a%2fb',
                    '/a?b', '/a#b', '/a//b', '/{id}', '/a\n', '/' + 'x'*128):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate(bad)

    def test_consistent_mount(self):
        for prefix in ('', '/rauthy', '/tools/id_1'):
            with self.subTest(prefix=prefix), tempfile.TemporaryDirectory() as tmp:
                tree = Path(tmp) / 'build'
                stage(tree, prefix)
                base = prefix + '/auth/v1'
                for file, marker in {
                    'src/common/src/constants.rs': f'AUTH_PATH: &str = "{prefix}/auth"',
                    'src/middlewares/src/csrf_protection.rs': f'strip_prefix("{base}")',
                    'src/data/src/entity/sessions.rs': f'"{base}/oidc/authorize"',
                    'src/api/src/oidc.rs': f'/.well-known/oauth-authorization-server{base}',
                    'src/data/src/email/login_location.rs': base + '/account',
                    'frontend/src/app.html': base + '/theme/',
                    'frontend/src/utils/helpers.ts': prefix + '/auth/${userId}/profile',
                    'frontend/src/hooks.server.js': base + '/i18n/',
                    'frontend/tests/helpers/browser.mjs': base.replace('/', r'\/') + r'\/_app',
                }.items():
                    self.assertIn(marker, (tree / file).read_text(), file)
                self.assertIn('/webauthn/auth/start', (tree / 'src/api/src/users.rs').read_text())
                self.assertFalse((tree / 'assets/static_html').exists())
                self.assertEqual((ROOT / 'migrations/hiqlite/2_init_data.sql').read_bytes(),
                                 (tree / 'migrations/hiqlite/2_init_data.sql').read_bytes())
                with self.assertRaises(FileExistsError):
                    stage(tree, prefix)
