import { test, expect } from '@playwright/test';

for (const mode of ['refuse', 'empty', 'stale']) {
  test(`owner setup stays closed on ${mode} save response`, async ({ page }) => {
    await page.goto(`./?mockOwnerLightningUnset=1&mockOwnerSave=${mode}`);
    await page.locator('#owner-lightning-address').fill('owner@wallet.example');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page.locator('.error-text')).toBeVisible();
    await expect(page.locator('.app-header')).toHaveCount(0);
  });
}

test('owner save persists across reload without retaining the address', async ({ page }) => {
  await page.goto('./?mockOwnerLightningUnset=1');
  await page.locator('#owner-lightning-address').fill('owner@wallet.example');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  await page.reload();
  await expect(page.locator('.app-header')).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('owner@wallet.example');
});

test('old backend without the owner fact is not trapped on unsupported setup', async ({ page }) => {
  await page.goto('./?mockOwnerStatus=missing');
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.locator('#owner-lightning-address')).toHaveCount(0);
});

test('first-run owner refusal changes no credentials', async ({ page }) => {
  await page.goto('./?mockProvisional=1&mockOwnerLightningUnset=1&mockOwnerSave=refuse');
  await page.locator('#new-password').fill('a-good-enough-one');
  await page.locator('#confirm-password').fill('a-good-enough-one');
  await page.locator('#owner-lightning-address').fill('owner@wallet.example');
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('#provisional-error')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('tg.mock.admin_password_set'))).toBeNull();
  await expect(page.locator('.app-header')).toHaveCount(0);
});
