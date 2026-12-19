import { test, expect } from 'niddy/playwright';

test('planning a trip shows the high tides', async ({ page }) => {
  await page.goto('/trip-planner');
  await page.fill('#trip-date', '2027-06-21');
  await page.click('#trip button[type=submit]');
  await expect(page.locator('#tide-times li')).toHaveText(['01:47', '14:12']);
});

test('tides differ by spot', async ({ page }) => {
  await page.goto('/');
  await page.click('#foot-trip-planner');
  await page.selectOption('#trip-spot', 'hatteras');
  await page.fill('#trip-date', '2027-06-21');
  await page.click('#trip button[type=submit]');
  await expect(page.locator('#tide-times li')).toHaveText(['09:47', '22:12']);
});

test('planning without a date asks for one', async ({ page }) => {
  await page.goto('/trip-planner');
  await page.click('#trip button[type=submit]');
  await expect(page.locator('#trip-error')).toHaveText('Pick a date.');
  await expect(page.locator('#tide-chart')).toHaveCount(0);
});

test('the tide chart is not loaded until a trip is planned', async ({ page }) => {
  await page.goto('/trip-planner');
  await expect(page.locator('#trip')).toBeVisible();
  await expect(page.locator('#tide-chart')).toHaveCount(0);
});
