import { test, expect } from 'niddy/playwright';

test('the roadmap is one click from the main menu, and says what works, what is next and what is later', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Roadmap' }).click();
  await expect(page).toHaveURL(/\/status\.html$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Where it stands' })).toBeVisible();
  const list = page.locator('.status-list');
  await expect(list.locator('.is-done').first()).toBeVisible();
  await expect(list.locator('.is-next')).toHaveCount(1);
  await expect(list.locator('.is-later')).not.toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Roadmap' })).toHaveAttribute('aria-current', 'page');
});
