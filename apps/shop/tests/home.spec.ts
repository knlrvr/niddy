import { test, expect } from 'niddy/playwright';

test('home page shows the featured products', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#featured li')).toHaveCount(2);
  await expect(page.locator('#cart-count')).toHaveText('(0)');
});

test('newsletter rejects a bad email', async ({ page }) => {
  await page.goto('/');
  await page.fill('#newsletter-email', 'not-an-email');
  await page.click('#newsletter button');
  await expect(page.locator('#newsletter-message')).toHaveText('That email doesn’t look right.');
});

test('newsletter accepts a good email', async ({ page }) => {
  await page.goto('/');
  await page.fill('#newsletter-email', 'angler@example.com');
  await page.click('#newsletter button');
  await expect(page.locator('#newsletter-message')).toHaveText('Thanks! Tide reports go to angler@example.com.');
});
