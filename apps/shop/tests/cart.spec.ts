import { test, expect } from 'niddy/playwright';
import { addToCartFrom, seedCart, spoon, surfRod } from './helpers';

test('add to cart updates the header badge', async ({ page }) => {
  await page.goto('/p/river-rod-7');
  await page.click('#add-to-cart');
  await expect(page.locator('#added')).toHaveText('Added 1 to your cart.');
  await expect(page.locator('#cart-count')).toHaveText('(1)');
});

test('the quantity stepper adds three at once', async ({ page }) => {
  await page.goto('/p/silver-spoon');
  await page.click('#qty-up');
  await page.click('#qty-up');
  await expect(page.locator('#qty')).toHaveText('3');
  await page.click('#add-to-cart');
  await expect(page.locator('#cart-count')).toHaveText('(3)');
});

test('cart totals ship free over $100', async ({ page }) => {
  await seedCart(page, [{ ...surfRod, qty: 1 }]);
  await page.goto('/cart');
  await expect(page.locator('#subtotal')).toHaveText('$189.00');
  await expect(page.locator('#shipping')).toHaveText('Free');
  await expect(page.locator('#total')).toHaveText('$189.00');
});

test('removing the last line empties the cart', async ({ page }) => {
  await seedCart(page, [{ ...spoon, qty: 2 }]);
  await page.goto('/cart');
  await expect(page.locator('#shipping')).toHaveText('$8.50');
  await page.click('[aria-label="Remove Silver spoon"]');
  await expect(page.locator('#cart-empty')).toBeVisible();
});

test('the cart survives a full reload', async ({ page }) => {
  await page.goto('/p/deep-diver');
  await page.click('#add-to-cart');
  await expect(page.locator('#cart-count')).toHaveText('(1)');
  await page.reload();
  await expect(page.locator('#cart-count')).toHaveText('(1)');
});

test('two products add up, with shipping under $100', async ({ page }) => {
  await addToCartFrom(page, 'silver-spoon', 2);
  await addToCartFrom(page, 'braid-20');
  await page.click('#nav-cart');
  await expect(page.locator('#cart-lines li')).toHaveCount(2);
  await expect(page.locator('#subtotal')).toHaveText('$36.00');
  await expect(page.locator('#total')).toHaveText('$44.50');
});
