import { test, expect } from 'niddy/playwright';

test.describe('landing page', () => {
  test('shows the headline and a 96-stitch swatch', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Run the tests your change touched.');
    await expect(page.locator('.swatch .stitch')).toHaveCount(96);
  });

  test('picking a changed file selects the tests that ran it', async ({ page }) => {
    await page.goto('/');
    const count = page.getByTestId('selected-count');
    await expect(count).toHaveText('18'); // cart/total.ts: 14 tests plus 4 smoke tests
    await page.getByLabel('src/checkout/tax.ts').check();
    await expect(count).toHaveText('13');
    await expect(page.locator('.stitch.is-selected')).toHaveCount(13);
  });

  test('a lockfile change runs everything; a README change runs only smoke tests', async ({ page }) => {
    await page.goto('/');
    const count = page.getByTestId('selected-count');
    await page.getByLabel('package-lock.json').check();
    await expect(count).toHaveText('96');
    await expect(page.locator('.swatch-why')).toContainText('Everything runs');
    await page.getByLabel('README.md').check();
    await expect(count).toHaveText('4');
  });

  test('copies the clone command', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    const command = page.locator('.hero [data-copy-text]');
    await expect(command).toHaveText(/^git clone https:\/\/github\.com\/.+\/niddy\.git$/);
    await page.locator('.hero [data-copy-button]').click();
    await expect(page.locator('.hero [data-copy-button]')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await command.textContent());
  });

  test('in-page links reach their sections', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'The audit' }).click();
    await expect(page).toHaveURL(/#audit$/);
    await expect(page.getByRole('heading', { name: 'Trust comes from the misses you can see.' })).toBeInViewport();
  });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of ['/', '/docs.html']) {
    test(`${path} never scrolls sideways`, async ({ page }) => {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test('the menu opens, closes and navigates', async ({ page }) => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeHidden();
    await menu.click();
    await expect(page.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true');
    await nav.getByRole('link', { name: 'How it works' }).click();
    await expect(nav).toBeHidden();
    await expect(page.getByRole('heading', { name: 'How a pull request gets its tests' })).toBeInViewport();
  });
});
