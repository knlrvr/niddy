import { test, expect } from 'niddy/playwright';
import { seedStorage } from './helpers';

test('the compare page starts empty', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-compare');
  await expect(page.locator('#compare-empty')).toBeVisible();
});

test('two products side by side', async ({ page }) => {
  await page.goto('/p/spin-reel-3000');
  await page.click('#compare-toggle');
  await page.goto('/p/baitcaster-mb');
  await page.click('#compare-toggle');
  await page.click('#nav-compare');
  await expect(page.locator('#compare-table tbody tr')).toHaveCount(2);
});

test('removing a product from the comparison', async ({ page }) => {
  await seedStorage(page, { 'tackle-compare': ['surf-rod-12', 'river-rod-7'] });
  await page.goto('/compare');
  await page.click('[aria-label="Stop comparing Surf rod, 12 ft"]');
  await expect(page.locator('#compare-table tbody tr')).toHaveCount(1);
});

test('a fourth product is refused', async ({ page }) => {
  await seedStorage(page, { 'tackle-compare': ['surf-rod-12', 'river-rod-7', 'braid-20'] });
  await page.goto('/p/mono-8');
  await page.click('#compare-toggle');
  await expect(page.locator('#compare-note')).toHaveText('You can compare up to 3 products.');
});
