import { test, expect } from 'niddy/playwright';

// The always-run set: niddy selects @smoke tests in every pull request.
test('home page shows the featured products', { tag: '@smoke' }, async ({ page }) => {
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

test('a featured product opens its page', async ({ page }) => {
  await page.goto('/');
  await page.click('#featured >> text=Baitcaster MB');
  await expect(page.locator('#product-name')).toHaveText('Baitcaster MB');
  await expect(page.locator('#product-price')).toContainText('$119.00');
});

test('the footer links to the FAQ', async ({ page }) => {
  await page.goto('/');
  await page.click('#foot-faq');
  await expect(page.locator('h1')).toHaveText('Questions');
});
