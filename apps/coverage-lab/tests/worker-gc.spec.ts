// niddy reads a web worker with best-effort coverage, which forgets code that ran once, as a classic
// worker started, when Chrome next collects garbage. That can happen at any time; here the test
// makes it happen.

import { test, expect, niddyChromiumArgs } from 'niddy/playwright';

test.use({
  launchOptions: {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: [...(process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1' ? [] : niddyChromiumArgs), '--js-flags=--expose-gc'],
  },
});

test('dedicated web worker after garbage collection', async ({ page }) => {
  await page.goto('/checkout.html');
  await expect(page.locator('#tax')).toHaveText('$6.86');
  await page.workers()[0].evaluate(async () => {
    const { gc } = globalThis as unknown as { gc: () => void };
    for (let i = 0; i < 3; i++) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
});
