// A provider callback consumes its login code on the first WebAuthn start.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { injectTemplates, launchChromium, ORIGIN, readBuiltHtml, serveUi } from './helpers/browser.mjs';

test('a stalled login prompt can be replaced without replaying the provider callback', async () => {
    const browser = await launchChromium();
    try {
        const context = await browser.newContext();
        const path = '/auth/v1/providers/callback';
        const start = '/auth/v1/users/webauthn_start';
        const requests = [];
        const html = injectTemplates(await readBuiltHtml('providers/callback.html'), {});
        await serveUi({
            context, documentPath: path, html, requests,
            handle: async (_route, request, url) => {
                if (request.method() !== 'POST') return;
                if (url.pathname === path) return { json: [{ code: 'login' }] };
                if (url.pathname === start) {
                    return { json: { code: 'pending', exp: 60, rcr: {
                        publicKey: { challenge: 'AQIDBA', rpId: 'localhost' },
                    } } };
                }
            },
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.addInitScript(() => {
            const prompts = [];
            navigator.credentials.get = options => new Promise((resolve, reject) => {
                prompts.push(options);
                document.body.dataset.prompts = String(prompts.length);
                document.body.dataset.aborted = String(prompts[0].signal.aborted);
                if (prompts.length === 2) {
                    document.body.dataset.shorter = String(
                        options.publicKey.timeout < prompts[0].publicKey.timeout,
                    );
                }
                options.signal.addEventListener('abort', () => reject(new DOMException('Aborted')));
            });
        });
        await page.goto(ORIGIN + path + '?state=example&code=example');
        await page.getByRole('button', { name: 'Use Passkey' }).click();
        await page.waitForSelector('body[data-prompts="2"][data-aborted="true"][data-shorter="true"]');
        assert.deepEqual(requests, ['POST ' + path, 'POST ' + start]);
    } finally {
        await browser.close();
    }
});
