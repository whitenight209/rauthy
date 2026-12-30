// Run against an isolated LOCAL_TEST server only. Read the disposable password on stdin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const origin = 'https://localhost:8443';
const mount = '/auth/v1/';
const issuer = origin + mount;
const password = readFileSync(0, 'utf8').trim();
assert.ok(password, 'Provide the local test password on stdin');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const discovery = await page.request.get(
    issuer + '.well-known/openid-configuration',
  );
  assert.ok(discovery.ok());
  const metadata = await discovery.json();
  assert.equal(metadata.issuer, issuer);
  for (const key of [
    'authorization_endpoint',
    'token_endpoint',
    'jwks_uri',
    'userinfo_endpoint',
  ]) {
    assert.ok(metadata[key].startsWith(issuer), key);
  }

  const outside = new Set();
  const requests = new Set();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !url.pathname.startsWith(mount)) {
      outside.add(url.pathname);
      return route.abort();
    }
    requests.add(url.pathname);
    return route.continue();
  });
  await page.goto(issuer + 'admin');
  const email = page.locator('input[type=email]').first();
  await email.fill('admin@localhost');
  await email.press('Enter');
  const pwd = page.locator('input[type=password]').first();
  await pwd.fill(password);
  await pwd.press('Enter');
  await page.waitForURL(issuer + 'admin/users');
  await page.getByText('Users', { exact: true }).first().waitFor();
  for (const route of ['oidc/authorize', 'oidc/callback', 'oidc/token']) {
    assert.ok(requests.has(mount + route), route);
  }
  assert.deepEqual([...outside], []);
  console.log('Discovery and browser login passed for ' + mount);
} finally {
  await browser.close();
}
