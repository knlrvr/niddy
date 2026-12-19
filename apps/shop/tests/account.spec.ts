import { test, expect } from 'niddy/playwright';

test('account tabs switch between orders and settings', async ({ page }) => {
  await page.goto('/account');
  await expect(page.locator('#tab-panel')).toHaveText('No orders yet. Your first cast is waiting.');
  await page.click('#tab-settings');
  await expect(page.locator('#tab-panel')).toHaveText('Email me tide reports: off');
});
