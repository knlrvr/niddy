// Under Playwright's default launch, Chrome keeps a cross-site iframe in the page's process. With
// site isolation on, as in desktop Chrome, it moves to a process of its own: an out-of-process
// iframe with its own V8 isolate, which the page's coverage never includes. Launch options force a
// new browser, so Playwright only allows them at the top of a file.

import { test, expect, niddyChromiumArgs } from 'niddy/playwright';

test.use({
  launchOptions: {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: [...(process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1' ? [] : niddyChromiumArgs), '--site-per-process'],
  },
});

test('cross-site iframe in its own process (site isolation on)', async ({ page }) => {
  await page.goto('/partners.html?frame=cross-site');
  await expect(page.frameLocator('iframe').locator('#half-day')).toHaveText('Half-day charter: $306');
});

test('out-of-process iframe, then the page navigates away', async ({ page }) => {
  await page.goto('/partners.html?frame=cross-site');
  await expect(page.frameLocator('iframe').locator('#half-day')).toHaveText('Half-day charter: $306');
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
});

// niddy can't read a frame the page removes on its own, between snapshots. The recording must say so.
test('out-of-process iframe removed by the page', async ({ page }) => {
  await page.goto('/partners.html?frame=cross-site');
  await expect(page.frameLocator('iframe').locator('#half-day')).toHaveText('Half-day charter: $306');
  await page.click('#hide-partners');
  await expect(page.locator('iframe')).toHaveCount(0);
});
