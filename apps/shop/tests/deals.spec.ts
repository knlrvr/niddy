import { test, expect } from 'niddy/playwright';

test('the deals countdown counts to the end of the sale', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-30T03:30:00Z'));
  await page.goto('/deals');
  await expect(page.locator('#deal-countdown')).toHaveText('Deals end in 2d 01h 30m');
});

test('after the sale the countdown says it ended', async ({ page }) => {
  // Half an hour after the sale ended.
  await page.clock.setFixedTime(new Date('2027-01-01T05:30:00Z'));
  await page.goto('/deals');
  await expect(page.locator('#deal-countdown')).toHaveText('Deals end in Ended');
});

test('the deals page lists every sale item', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-deals');
  await expect(page.locator('#deal-list li')).toHaveCount(3);
});

test('a deal goes in the cart at the sale price', async ({ page }) => {
  await page.goto('/deals');
  await page.click('text=Mono line, 8 lb');
  await page.click('#add-to-cart');
  await page.click('#nav-cart');
  await expect(page.locator('#subtotal')).toHaveText('$7.00');
});
