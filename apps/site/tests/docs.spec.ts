import { test, expect } from 'niddy/playwright';

test('the quickstart is one click from the landing page, and back', async ({ page }) => {
  await page.goto('/');
  await page.locator('.hero').getByRole('link', { name: 'Read the quickstart' }).click();
  await expect(page).toHaveURL(/\/docs\.html$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Quickstart' })).toBeVisible();
  await expect(page.locator('.docs-steps > li')).toHaveCount(5);
  await page.getByRole('link', { name: 'Back to the overview' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Run the tests your change touched.');
});

test('each quickstart code block copies its own text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs.html');
  const step = page.locator('.docs-steps > li').filter({ hasText: 'Run your tests and read the map' });
  await step.getByRole('button', { name: 'Copy' }).click();
  await expect(step.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npx playwright test\nnpx niddy doctor\nnpx niddy map');
});
