// A test that fails half the time, for `niddy flake repro` (scripts/check-repro.mjs). Run on its
// own, by playwright.repro.config.ts.

import { expect, test } from 'niddy/playwright';

test('a coin flip', async ({ page }) => {
  await page.goto('/events.html');
  await expect(page.locator('#greeting')).toHaveText('Hello, Jane');
  expect(Math.random(), 'heads').toBeLessThan(0.5);
});
