import { test, expect } from 'niddy/playwright';

test('a gift card balance', async ({ page }) => {
  await page.goto('/gift-cards');
  await page.fill('#gift-code', 'trout-2026');
  await page.click('#gift-card button');
  await expect(page.locator('#gift-result')).toHaveText('Balance: $50.00');
});

test('an unknown gift card code', async ({ page }) => {
  await page.goto('/gift-cards');
  await page.fill('#gift-code', 'NOPE-0000');
  await page.click('#gift-card button');
  await expect(page.locator('#gift-result')).toHaveText('We don’t recognize that code.');
});

test('checking without a code asks for one', async ({ page }) => {
  await page.goto('/');
  await page.click('#foot-gift-cards');
  await page.click('#gift-card button');
  await expect(page.locator('#gift-result')).toHaveText('Enter the code on the back of your card.');
});
