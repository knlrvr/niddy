import { test, expect } from 'niddy/playwright';

for (const path of ['/', '/docs.html', '/status.html']) {
  test(`${path} footer links to the repository, the maintainer and the license`, async ({ page }) => {
    await page.goto(path);
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'Repo', exact: true })).toHaveAttribute('href', 'https://github.com/knlrvr/niddy');
    await expect(footer.getByRole('link', { name: '@knlrvr' })).toHaveAttribute('href', 'https://github.com/knlrvr');
    await expect(footer.getByRole('link', { name: 'Issues', exact: true })).toHaveAttribute('href', 'https://github.com/knlrvr/niddy/issues');
    await expect(footer.getByRole('link', { name: 'MIT license' })).toHaveAttribute('href', 'https://github.com/knlrvr/niddy/blob/main/LICENSE');
  });
}

test('the footer quickstart link opens the docs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Project' }).getByRole('link', { name: 'Quickstart' }).click();
  await expect(page).toHaveURL(/\/docs\.html$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Quickstart' })).toBeVisible();
});
