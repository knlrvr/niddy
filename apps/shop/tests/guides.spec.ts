import { test, expect } from 'niddy/playwright';

test('the guides page lists every guide', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-guides');
  await expect(page.locator('#guide-list li')).toHaveCount(3);
});

test('filtering guides by topic', async ({ page }) => {
  await page.goto('/guides');
  await page.click('#topic-river');
  await expect(page.locator('#guide-list li')).toHaveText(['Reading a river']);
});

test('a guide links to the gear it uses', async ({ page }) => {
  await page.goto('/guides/spooling-braid');
  await page.click('#guide-product');
  await expect(page.locator('#product-name')).toHaveText('Braided line, 20 lb');
});

test('saying a guide helped', async ({ page }) => {
  await page.goto('/guides/first-surf-cast');
  await page.click('#feedback-yes');
  await expect(page.locator('#feedback-thanks')).toBeVisible();
});

test('saying a guide did not help asks what was missing', async ({ page }) => {
  await page.goto('/guides/reading-a-river');
  await page.click('#feedback-no');
  await page.fill('#feedback-comment', 'More on nymphs, please.');
  await page.click('#feedback-more button');
  await expect(page.locator('#feedback-thanks')).toBeVisible();
});
