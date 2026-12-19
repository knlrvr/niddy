import { test, expect } from 'niddy/playwright';
import { SIGNED_IN } from './helpers';

// Every test here starts signed in, with the session the setup project saved.
test.use({ storageState: SIGNED_IN });

test('account greets the signed-in angler', async ({ page }) => {
  await page.goto('/account');
  await expect(page.locator('#account-greeting')).toHaveText('Hello, Rae');
});

test('account tabs switch between orders and settings', async ({ page }) => {
  await page.goto('/account');
  await expect(page.locator('#tab-panel')).toHaveText('No orders yet. Your first cast is waiting.');
  await page.click('#tab-settings');
  await expect(page.locator('#tab-panel')).toHaveText('Email me tide reports: off');
});

test('past orders list both orders', async ({ page }) => {
  await page.goto('/account');
  await page.click('#to-orders');
  await expect(page.locator('#order-list li')).toHaveCount(2);
  await expect(page.locator('#order-list li').first()).toContainText('A1042, placed 2026-11-02: $24.00');
});

test('order again puts the order back in the cart', async ({ page }) => {
  await page.goto('/account/orders');
  await page.click('[aria-label="Order A1042 again"]');
  await expect(page.locator('#cart-count')).toHaveText('(4)');
});

test('signing out returns to the login page', async ({ page }) => {
  await page.goto('/account');
  await page.click('#sign-out');
  await expect(page).toHaveURL(/\/account\/login$/);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/account\/login$/);
});
