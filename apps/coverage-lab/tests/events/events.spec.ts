// The event recording suite: the account page (src/events.ts) plants secrets everywhere, and
// scripts/check-events.mjs checks what niddy wrote. Run on its own, by playwright.events.config.ts.

import { expect, test } from 'niddy/playwright';

test.describe('with events on', () => {
  test.use({
    niddyEvents: { headers: ['content-type', 'x-lab-run'], bodies: ['/api/flags.json'] },
    // State the test starts with, as a signed-in suite's storageState would give it.
    storageState: {
      cookies: [{ name: 'returning', value: 'preset-secret-111', domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }],
      origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'lab-prefs', value: 'roomy' }] }],
    },
  });

  test('records the account page', async ({ page }) => {
    await page.goto('/events.html');
    await expect(page.locator('#greeting')).toHaveText('Hello, Jane');
    await page.locator('#password').fill('typed-secret-000');
    await page.locator('#password').press('Enter');
    await test.step('check out', async () => {
      await page.getByTestId('checkout').click();
      await expect(page.locator('#flags')).toHaveText('checkout: v2');
    });
    const error = page.waitForEvent('pageerror');
    await page.locator('#break').click();
    await error;
  });
});

test('records no events by default', async ({ page }) => {
  await page.goto('/events.html');
  await expect(page.locator('#greeting')).toHaveText('Hello, Jane');
});
