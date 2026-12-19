import { test, expect } from 'niddy/playwright';
import { seedStorage } from './helpers';

test('saving a product to the wishlist', async ({ page }) => {
  await page.goto('/p/surf-rod-12');
  await page.click('#wishlist-toggle');
  await expect(page.locator('#wishlist-toggle')).toHaveText('Saved to wishlist');
  await page.click('#nav-wishlist');
  await expect(page.locator('#wishlist-items li')).toHaveCount(1);
});

test('an empty wishlist says so', async ({ page }) => {
  await page.goto('/wishlist');
  await expect(page.locator('#wishlist-empty')).toBeVisible();
});

test('moving a wishlist item to the cart', async ({ page }) => {
  await seedStorage(page, { 'tackle-wishlist': ['braid-20'] });
  await page.goto('/wishlist');
  await page.click('[aria-label="Move Braided line, 20 lb to cart"]');
  await expect(page.locator('#cart-count')).toHaveText('(1)');
  await expect(page.locator('#wishlist-empty')).toBeVisible();
});

test('removing a wishlist item', async ({ page }) => {
  await seedStorage(page, { 'tackle-wishlist': ['braid-20', 'deep-diver'] });
  await page.goto('/wishlist');
  await page.click('[aria-label="Remove Deep diver crankbait"]');
  await expect(page.locator('#wishlist-items li')).toHaveCount(1);
});
