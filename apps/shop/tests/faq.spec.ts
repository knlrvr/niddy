import { test, expect } from 'niddy/playwright';

test('opening an answer', async ({ page }) => {
  await page.goto('/faq');
  await page.click('#faq-shipping');
  await expect(page.locator('#faq-shipping-answer')).toHaveText('Free over $100, otherwise $8.50.');
});

test('opening another answer closes the first', async ({ page }) => {
  await page.goto('/faq');
  await page.click('#faq-shipping');
  await page.click('#faq-licenses');
  await expect(page.locator('#faq-shipping-answer')).toHaveCount(0);
  await expect(page.locator('#faq-licenses-answer')).toBeVisible();
});

test('a link to an answer opens it', async ({ page }) => {
  await page.goto('/faq#returns');
  await expect(page.locator('#faq-returns-answer')).toHaveText('Yes, within 30 days of delivery.');
});
