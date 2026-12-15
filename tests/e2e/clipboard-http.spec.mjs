import { test, expect } from '@playwright/test';
import { createServer } from 'vite';
import os from 'node:os';
import { setupMockBackend } from './helpers/mock-backend.mjs';

const HYDRATE_TIMEOUT = 15000;

function lanIPv4Address() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) {
        return address.address;
      }
    }
  }
  return null;
}

test.describe('Lightning copy button on a non-secure HTTP origin', () => {
  let server;
  let origin;

  test.beforeAll(async () => {
    const lanAddress = lanIPv4Address();
    if (!lanAddress) return;
    server = await createServer({
      root: process.cwd(),
      logLevel: 'error',
      server: { host: '0.0.0.0', port: 0 },
    });
    await server.listen();
    const port = server.httpServer.address().port;
    origin = `http://${lanAddress}:${port}`;
  });

  test.afterAll(async () => {
    if (server) await server.close();
  });

  test('copies the invoice and shows Copied! instead of Failed!', async ({ page }) => {
    test.skip(!origin, 'no non-loopback IPv4 address available');

    await setupMockBackend(page);
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#tab-lightning', { timeout: HYDRATE_TIMEOUT });

    const context = await page.evaluate(() => ({
      secure: window.isSecureContext,
      clipboard: typeof navigator.clipboard,
    }));
    expect(context.secure).toBe(false);
    expect(context.clipboard).toBe('undefined');

    await expect(page.locator('#tab-lightning')).toHaveAttribute(
      'data-disabled',
      'false',
      { timeout: HYDRATE_TIMEOUT }
    );
    await page.locator('#tab-lightning').click();
    await page.waitForSelector('#lightning-unit-amount', { timeout: HYDRATE_TIMEOUT });

    // Wrap execCommand so the test can observe the selected text without
    // needing a secure-context clipboard API to read it back.
    await page.evaluate(() => {
      const original = document.execCommand.bind(document);
      window.__copyCalls = [];
      document.execCommand = (command, ...args) => {
        const result = original(command, ...args);
        if (command === 'copy') {
          const active = document.activeElement;
          window.__copyCalls.push({
            value: active && 'value' in active ? active.value : '',
            result,
          });
        }
        return result;
      };
    });

    await page.locator('.tollgate-captive-portal-method-submit button.cta').click();
    const copyButton = page.locator('.tollgate-captive-portal-method-invoice-actions button');
    await copyButton.waitFor({ state: 'visible', timeout: HYDRATE_TIMEOUT });
    await expect(copyButton).toHaveText('Copy');

    await copyButton.click();
    await expect(copyButton).toHaveText('Copied!');

    const calls = await page.evaluate(() => window.__copyCalls);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.at(-1)).toEqual({ value: 'lnbc1mockinvoice', result: true });
  });
});
