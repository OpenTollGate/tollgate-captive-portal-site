import { test, expect } from '@playwright/test';

test.describe('admin board: address plan', () => {
  test('shows a clear plan with inventory and reservations', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto('./?mockCredentialState=set#/address-plan');
    await expect(page.getByRole('heading', { name: 'Address Plan' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('No address conflicts detected')).toBeVisible();
    await expect(page.getByText('Guest / LAN').first()).toBeVisible();
    await expect(page.getByText('Management / private').first()).toBeVisible();
    await expect(page.getByText('192.168.97.0/24')).toBeVisible();
    await expect(page.getByText('192.168.2.0/24')).toBeVisible();
    await expect(page.getByText('192.168.2.1').first()).toBeVisible();
    await expect(page.locator('.badge-success').filter({ hasText: 'Clear' })).toBeVisible();

    expect(errors, `page errors:\n${errors.join('\n')}`).toEqual([]);
  });

  test('flags collisions with code, message and remediation', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto('./?mockCredentialState=set&mockConflict=1#/address-plan');
    await expect(page.getByRole('heading', { name: 'Address Plan' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('2 address conflict(s) detected')).toBeVisible();
    await expect(page.getByText('management-upstream-overlap')).toBeVisible();
    await expect(page.getByText('reserved-gateway-overlap')).toBeVisible();
    await expect(page.getByText(/overlaps upstream network 192\.168\.2\.0\/24/)).toBeVisible();
    await expect(page.getByText(/tollgate network private set-address/)).toBeVisible();
    await expect(page.locator('.badge-error').filter({ hasText: 'Conflict' })).toBeVisible();

    expect(errors, `page errors:\n${errors.join('\n')}`).toEqual([]);
  });
});
