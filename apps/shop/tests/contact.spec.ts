import { test, expect } from 'niddy/playwright';

test('the contact form lists every problem', async ({ page }) => {
  await page.goto('/contact');
  await page.click('#contact button[type=submit]');
  await expect(page.locator('#contact-errors li')).toHaveText([
    'Enter a valid email.',
    'Pick a topic.',
    'Tell us a little more (10 characters or more).',
  ]);
});

test('a complete message is sent', async ({ page }) => {
  await page.goto('/');
  await page.click('#foot-contact');
  await page.fill('#contact-email', 'rae@example.com');
  await page.selectOption('#contact-topic', 'gear');
  // 16 characters: over the 10 the form asks for.
  await page.fill('#contact-message', 'Which reel fits?');
  await page.click('#contact button[type=submit]');
  await expect(page.locator('#contact-sent')).toBeVisible();
});

test('a short message is refused', async ({ page }) => {
  await page.goto('/contact');
  await page.fill('#contact-email', 'rae@example.com');
  await page.selectOption('#contact-topic', 'order');
  await page.fill('#contact-message', 'Hi');
  await page.click('#contact button[type=submit]');
  await expect(page.locator('#contact-errors li')).toHaveText(['Tell us a little more (10 characters or more).']);
});
