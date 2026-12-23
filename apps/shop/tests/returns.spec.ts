import { test, expect } from 'niddy/playwright';

// A return request and its status, in order: the second test looks up the return the first one
// created, through the server. Serial mode runs them in one worker, in order, and skips the rest
// once one fails.
test.describe.serial('a return, start to finish', () => {
  let returnId = '';

  test('requesting a return gives a return number', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-10T12:00:00Z'));
    await page.goto('/returns');
    await page.fill('#return-order', 'A1077');
    // 20 days before: inside the 30-day window.
    await page.fill('#return-delivered', '2026-11-20');
    await page.selectOption('#return-reason', 'wrong-size');
    await page.click('#return-request button');
    await expect(page.locator('#return-message')).toHaveText(/^Return R\d+ received\.$/);
    returnId = (await page.locator('#return-message').textContent())!.match(/R\d+/)![0];
  });

  test('the return number shows its status', async ({ page }) => {
    await page.goto('/returns');
    await page.fill('#return-id', returnId);
    await page.click('#return-lookup button');
    await expect(page.locator('#return-status')).toHaveText(`Return ${returnId} for order A1077: Received`);
  });
});

test('a return after 30 days is refused', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00Z'));
  await page.goto('/');
  await page.click('#foot-returns');
  await page.fill('#return-order', 'A1042');
  await page.fill('#return-delivered', '2026-11-02');
  await page.selectOption('#return-reason', 'damaged');
  await page.click('#return-request button');
  await expect(page.locator('#return-message')).toHaveText('Returns close 30 days after delivery.');
});

test('an unknown return number', async ({ page }) => {
  await page.goto('/returns');
  await page.fill('#return-id', 'R0000');
  await page.click('#return-lookup button');
  await expect(page.locator('#return-status')).toHaveText('No return with that number.');
});
