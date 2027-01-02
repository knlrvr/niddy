// Workers made from a blob. Their code has no URL in the build, so coverage alone can't say which
// files it came from.

import { test, expect } from 'niddy/playwright';

test('web worker built into the page', async ({ page }) => {
  await page.goto('/inline.html');
  await expect(page.locator('#strongest')).toHaveText('palomar');
});

test('web worker built into the page, terminated by it', async ({ page }) => {
  await page.goto('/inline.html');
  await expect(page.locator('#strongest')).toHaveText('palomar');
  await page.click('#stop');
});

// Nothing in the build says what this worker ran, so niddy must flag the test incomplete.
test('web worker whose code the page puts together as it runs', async ({ page }) => {
  await page.goto('/inline.html');
  await page.click('#make');
  await expect(page.locator('#made')).toHaveText('made at /inline.html');
});
