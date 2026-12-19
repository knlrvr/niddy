import { test, expect } from 'niddy/playwright';
import { seedCart, spoon } from './helpers';

test('checkout lists every problem with the form', async ({ page }) => {
  await seedCart(page, [{ ...spoon, qty: 1 }]);
  await page.goto('/checkout');
  await expect(page.locator('#order-total')).toHaveText('Total: $14.50');
  await page.fill('#email', 'nope');
  await page.click('#checkout button[type=submit]');
  await expect(page.locator('#errors li')).toHaveText(['Enter your name.', 'Enter a valid email.', 'Enter a 5-digit postcode.']);
});

test('checkout from the cart places an order and empties the cart', async ({ page }) => {
  await seedCart(page, [{ ...spoon, qty: 1 }]);
  await page.goto('/cart');
  await page.click('#to-checkout');
  await page.fill('#name', 'Rae');
  await page.fill('#email', 'rae@example.com');
  await page.fill('#postcode', '04101');
  await page.click('#checkout button[type=submit]');
  await expect(page.locator('#order-placed')).toHaveText('Order placed for Rae: $14.50.');
  await expect(page.locator('#cart-count')).toHaveText('(0)');
});

test('checkout with an empty cart sends you shopping', async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.locator('#checkout-empty')).toBeVisible();
});
