// Shared workers belong to the browser, like service workers, and close with the last page that uses
// them, which Chrome sends no event for.

import { test, expect } from 'niddy/playwright';

test('shared worker', async ({ page }) => {
  await page.goto('/orders.html');
  await expect(page.locator('#orders')).toHaveText('3');
});

test('shared worker that closed with its last page', async ({ page }) => {
  await page.goto('/orders.html');
  await expect(page.locator('#orders')).toHaveText('3');
  await page.goto('/help.html');
  await expect(page.locator('#help-text')).toBeVisible();
});

// With a debugger attached to the worker, a page that reloads never hears from it again.
test('shared worker whose page reloads', async ({ page }) => {
  await page.goto('/orders.html');
  await expect(page.locator('#orders')).toHaveText('3');
  await page.reload();
  await expect(page.locator('#orders')).toHaveText('3');
});

test('shared worker built into the page', async ({ page }) => {
  await page.goto('/orders.html');
  await page.click('#start-clock');
  await expect(page.locator('#clock')).toHaveText('High tide at 18:40');
});
