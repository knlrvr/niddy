// Twenty tests, each moving through the app a different way, plus one that fails on its first
// attempt so retries are recorded too. Three more, with site isolation on, are in
// site-isolation.spec.ts, and four on pages outside the test's own context are in
// shared-page.spec.ts. The assertions only check the UI; the real check is
// scripts/check.mjs, which compares each test's recorded files with tests/expected.json.

import { test, expect } from 'niddy/playwright';

test('home only', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
});

test('full-page navigation: home to products', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
  await page.click('#nav-products');
  await expect(page.locator('#product-list li')).toHaveCount(3);
  // The products page's iframe runs src/widget.ts, which the expected answer needs. Without this,
  // the test can end before the iframe has run anything.
  await expect(page.frameLocator('iframe').locator('#reel-of-week')).toBeVisible();
});

test('three hops: home, products, checkout', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-products');
  await expect(page.locator('#product-list li')).toHaveCount(3);
  await expect(page.frameLocator('iframe').locator('#reel-of-week')).toBeVisible();
  await page.click('#nav-checkout');
  await expect(page.locator('#tax')).toHaveText('$6.86');
});

test('client-side route with lazy import: cart', async ({ page }) => {
  await page.goto('/');
  await page.click('#link-cart');
  await expect(page.locator('#cart-total')).toHaveText('Cart total: $36.74');
});

test('client-side route: about, cart never loads', async ({ page }) => {
  await page.goto('/');
  await page.click('#link-about');
  await expect(page.locator('#about-text')).toBeVisible();
});

test('popup window that closes itself', async ({ page }) => {
  await page.goto('/');
  const popupPromise = page.waitForEvent('popup');
  await page.click('#help');
  const popup = await popupPromise;
  await expect(popup.locator('#help-text')).toBeVisible();
  const closed = popup.waitForEvent('close');
  // The button closes the popup, which can happen before Playwright hears back from its click.
  // That's the click working, so only an error from a popup that's still open counts.
  await popup.click('#done').catch((e) => {
    if (!popup.isClosed()) throw e;
  });
  await closed;
});

test('popup the test closes with popup.close()', async ({ page }) => {
  await page.goto('/');
  const popupPromise = page.waitForEvent('popup');
  await page.click('#help');
  const popup = await popupPromise;
  // Tide times load only on click, after the popup's first read, so only a read at close sees them.
  await popup.click('#tide-times');
  await expect(popup.locator('#tides')).toHaveText('Next high tide: 18:40');
  await popup.close();
  await expect(page.locator('#welcome')).toBeVisible();
});

// A cross-site popup without an opener runs in a process of its own, so only its own read before
// popup.close() can see what it ran.
test('cross-site popup in its own process, closed with popup.close()', async ({ page }) => {
  await page.goto('/partners.html?frame=same-site');
  const popupPromise = page.waitForEvent('popup');
  await page.click('#charter-help');
  const popup = await popupPromise;
  await popup.click('#tide-times');
  await expect(popup.locator('#tides')).toHaveText('Next high tide: 18:40');
  await popup.close();
  await expect(page.locator('#charter-help')).toBeVisible();
});

test('same-origin iframe', async ({ page }) => {
  await page.goto('/products.html');
  await expect(page.frameLocator('iframe').locator('#reel-of-week')).toBeVisible();
});

test('cross-origin iframe on the same site (another port)', async ({ page }) => {
  await page.goto('/partners.html?frame=same-site');
  await expect(page.frameLocator('iframe').locator('#half-day')).toHaveText('Half-day charter: $306');
});

test('cross-site iframe (shares the page process by default)', async ({ page }) => {
  await page.goto('/partners.html?frame=cross-site');
  await expect(page.frameLocator('iframe').locator('#half-day')).toHaveText('Half-day charter: $306');
});

test('dedicated web worker: checkout tax', async ({ page }) => {
  await page.goto('/checkout.html');
  await expect(page.locator('#tax')).toHaveText('$6.86');
});

test('dedicated web worker, then the page navigates away', async ({ page }) => {
  await page.goto('/checkout.html');
  await expect(page.locator('#tax')).toHaveText('$6.86');
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
});

// A worker the page terminates takes its coverage with it. Its source map still lists every file
// built into it, so niddy counts them all.
test('dedicated web worker terminated by the page', async ({ page }) => {
  await page.goto('/checkout.html');
  await expect(page.locator('#tax')).toHaveText('$6.86');
  await page.click('#stop-tax');
});

// This one loaded more code before it was terminated, which its own source map doesn't list. niddy
// can't tell what it ran, so it must flag the test incomplete.
test('dedicated web worker that loads more code, terminated by the page', async ({ page }) => {
  await page.goto('/checkout.html');
  await page.click('#find-depot');
  await expect(page.locator('#depot')).toHaveText('Harbour Street');
});

test('service worker answers a request with app code', async ({ page }) => {
  await page.goto('/stock.html');
  await expect(page.locator('#stock')).toHaveText('7');
});

// Stopping the service worker before the test ends throws away its coverage. Its source map still
// lists every file built into it, so niddy counts them all.
test('service worker stopped before the test ends', async ({ page }) => {
  await page.goto('/stock.html');
  await expect(page.locator('#stock')).toHaveText('7');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
});

test('service worker that stops and starts again', async ({ page }) => {
  await page.goto('/stock.html');
  await expect(page.locator('#stock')).toHaveText('7');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  const answer = await page.evaluate(async () => (await fetch('/api/stock?sku=rod-9ft')).json());
  expect(answer).toEqual({ inStock: 3 });
});

test('reload after running a function', async ({ page }) => {
  await page.goto('/');
  await page.click('#promo');
  await expect(page.locator('#promo-out')).toHaveText('Promo applied: 90.00');
  await page.reload();
  await expect(page.locator('#welcome')).toBeVisible();
});

test('back navigation', async ({ page }) => {
  await page.goto('/');
  await page.click('#promo');
  await expect(page.locator('#promo-out')).toHaveText('Promo applied: 90.00');
  await page.click('#nav-products');
  await expect(page.locator('#product-list li')).toHaveCount(3);
  await page.goBack();
  await expect(page.locator('#welcome')).toBeVisible();
});

test.describe('retries', () => {
  test.describe.configure({ retries: 1 });

  test('fails on the first attempt, passes on the retry', async ({ page }, testInfo) => {
    await page.goto('/');
    await expect(page.locator('#welcome')).toBeVisible();
    // Fails on purpose the first time, after the page has run, so the failed attempt has
    // coverage to record. Its record must survive the retry's.
    expect(testInfo.retry, 'this test fails on purpose on its first attempt').toBeGreaterThan(0);
  });
});
