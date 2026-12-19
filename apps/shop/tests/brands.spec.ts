import { test, expect } from 'niddy/playwright';

test('the brands page lists every brand', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-brands');
  await expect(page.locator('#brand-list li')).toHaveCount(3);
});

test('a brand page shows its story and products', async ({ page }) => {
  await page.goto('/brands/kestrel');
  await expect(page.locator('#brand-story')).toContainText('small rivers');
  await expect(page.locator('#product-list li')).toHaveCount(3);
});

test('following a brand survives a reload', async ({ page }) => {
  await page.goto('/brands/driftline');
  await page.click('#follow-brand');
  await expect(page.locator('#follow-brand')).toHaveText('Following Driftline');
  await page.reload();
  await expect(page.locator('#follow-brand')).toHaveText('Following Driftline');
});

test('unfollowing a brand', async ({ page }) => {
  await page.goto('/brands/old-harbor');
  await page.click('#follow-brand');
  await page.click('#follow-brand');
  await expect(page.locator('#follow-brand')).toHaveText('Follow Old Harbor');
});
