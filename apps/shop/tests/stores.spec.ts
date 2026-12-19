import { test, expect } from 'niddy/playwright';

test('the footer opens the store list', async ({ page }) => {
  await page.goto('/');
  await page.click('#foot-stores');
  await expect(page.locator('#store-list li')).toHaveCount(4);
});

test('filtering stores by state', async ({ page }) => {
  await page.goto('/stores');
  await page.selectOption('#store-state', 'NC');
  await expect(page.locator('#store-list li')).toHaveCount(2);
});

test('finding the nearest store by postcode', async ({ page }) => {
  await page.goto('/stores');
  await page.fill('#nearest-postcode', '04600');
  await page.click('#nearest-form button');
  await expect(page.locator('#nearest')).toHaveText('Nearest store: Bar Harbor');
});

test('a short postcode is refused', async ({ page }) => {
  await page.goto('/stores');
  await page.fill('#nearest-postcode', '041');
  await page.click('#nearest-form button');
  await expect(page.locator('#nearest')).toHaveText('Enter a 5-digit postcode.');
});
