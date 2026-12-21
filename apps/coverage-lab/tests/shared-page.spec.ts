// Pages that don't come from the test's own `page` fixture. A serial group shares one page made in
// beforeAll, and a test makes a context of its own with browser.newContext(). Each test's record
// must hold what ran on those pages during that test (and, for the first test, during beforeAll),
// not what earlier tests ran there. scripts/check.mjs checks them against tests/expected.json.

import { test, expect } from 'niddy/playwright';
import type { Page } from '@playwright/test';

// Contexts made with browser.newContext() don't get the config's baseURL.
const app = 'http://localhost:4173';

test.describe.serial('a page shared across tests', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto(`${app}/`);
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test('shared page, first test: the home page beforeAll opened', async () => {
    await expect(page.locator('#welcome')).toBeVisible();
  });

  test('shared page, second test: client-side route to the cart', async () => {
    await page.click('#link-cart');
    await expect(page.locator('#cart-total')).toHaveText('Cart total: $36.74');
  });

  test('shared page, third test: full-page navigation to products', async () => {
    await page.goto(`${app}/products.html`);
    await expect(page.locator('#product-list li')).toHaveCount(3);
    await expect(page.frameLocator('iframe').locator('#reel-of-week')).toBeVisible();
  });
});

test('a context the test makes itself, closed before the test ends', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${app}/products.html`);
  await expect(page.locator('#product-list li')).toHaveCount(3);
  await expect(page.frameLocator('iframe').locator('#reel-of-week')).toBeVisible();
  await context.close();
});
