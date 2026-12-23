import { test, expect } from 'niddy/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { addToCartFrom, braid, seedCart, spoon, surfRod } from './helpers';

test('add to cart updates the header badge', async ({ page }) => {
  await page.goto('/p/river-rod-7');
  await page.click('#add-to-cart');
  await expect(page.locator('#added')).toHaveText('Added 1 to your cart.');
  await expect(page.locator('#cart-count')).toHaveText('(1)');
});

test('the quantity stepper stays between 1 and 9', async ({ page }) => {
  await page.goto('/p/silver-spoon');
  await page.click('#qty-down');
  await expect(page.locator('#qty')).toHaveText('1');
  for (let i = 0; i < 9; i++) await page.click('#qty-up');
  await expect(page.locator('#qty')).toHaveText('9');
  await page.click('#add-to-cart');
  await expect(page.locator('#cart-count')).toHaveText('(9)');
});

test('cart totals ship free over $100', async ({ page }) => {
  await seedCart(page, [{ ...surfRod, qty: 1 }]);
  await page.goto('/cart');
  await expect(page.locator('#subtotal')).toHaveText('$189.00');
  await expect(page.locator('#shipping')).toHaveText('Free');
  await expect(page.locator('#total')).toHaveText('$189.00');
});

test('removing the last line empties the cart', async ({ page }) => {
  await seedCart(page, [{ ...spoon, qty: 2 }, { ...braid, qty: 1 }]);
  await page.goto('/cart');
  await expect(page.locator('#shipping')).toHaveText('$8.50');
  // The line clicked goes, not another.
  await page.click('[aria-label="Remove Braided line, 20 lb"]');
  await expect(page.locator('#subtotal')).toHaveText('$12.00');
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

// One page for the whole group, made in beforeAll and passed from test to test, as serial groups
// often do. Each test's record holds only what ran on it during that test.
test.describe.serial('one page through a purchase', () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser, baseURL }) => {
    context = await browser.newContext({ baseURL });
    page = await context.newPage();
    await page.goto(`/p/${surfRod.id}`);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('shared page: add a surf rod to the cart', async () => {
    await page.click('#add-to-cart');
    await expect(page.locator('#cart-count')).toHaveText('(1)');
  });

  test('shared page: the cart shows it, client-side', async () => {
    await page.click('#nav-cart');
    await expect(page.locator('#subtotal')).toHaveText('$189.00');
  });
});
