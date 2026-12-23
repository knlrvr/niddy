import { test, expect } from 'niddy/playwright';

test('a search in the URL matches names and descriptions', async ({ page }) => {
  await page.goto('/search?q=rod');
  // Two rods by name, and the spinning reel "for most rods" by its description.
  await expect(page.locator('#search-results li')).toHaveCount(3);
});

test('typing a query narrows the results', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-search');
  await page.fill('#search-input', 'line');
  await expect(page.locator('#search-results li')).toHaveCount(2);
  await expect(page).toHaveURL(/\?q=line$/);
});

test('every word must match', async ({ page }) => {
  // "rod" alone would also match the surf rod and the spinning reel "for most rods".
  await page.goto('/search?q=river%20rod');
  await expect(page.locator('#search-results li')).toHaveText(['River rod, 7 ft $79.00']);
});

test('a search with no match says so', async ({ page }) => {
  await page.goto('/search?q=harpoon');
  await expect(page.locator('#search-empty')).toHaveText('No tackle matches “harpoon”.');
});

test('clearing the search empties the results', async ({ page }) => {
  await page.goto('/search?q=reel');
  await expect(page.locator('#search-results li')).not.toHaveCount(0);
  await page.click('#search-clear');
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.locator('#search-results li')).toHaveCount(0);
});
