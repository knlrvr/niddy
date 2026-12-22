import { test, expect } from 'niddy/playwright';
// The swatch's numbers are the storefront's real ones (the storefront suite checks them); these
// tests check the page shows them.
import { CHANGES, SPECS, TOTAL } from '../src/swatch/data.ts';

const change = (file: string) => CHANGES.find((c) => c.file === file)!;
const count = (file: string) => {
  const selected = change(file).selected;
  return selected === 'all' ? TOTAL : selected.length;
};

test.describe('landing page', () => {
  test('shows the headline and a stitch for each of the storefront tests', { tag: '@smoke' }, async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Run the tests your change touched.');
    await expect(page.locator('.swatch .stitch')).toHaveCount(TOTAL);
    await expect(page.locator('#swatch-size')).toHaveText(`${SPECS.length} spec files, ${TOTAL} tests`);
  });

  test('picking a changed file selects the tests niddy picked for it', async ({ page }) => {
    await page.goto('/');
    const selected = page.getByTestId('selected-count');
    await expect(selected).toHaveText(String(count('src/lib/totals.ts')));
    await page.getByLabel('src/components/size-guide-button.tsx').check();
    await expect(selected).toHaveText(String(count('src/components/size-guide-button.tsx')));
    await expect(page.locator('.stitch.is-selected')).toHaveCount(count('src/components/size-guide-button.tsx'));
    await expect(page.locator('.swatch-why')).toHaveText(change('src/components/size-guide-button.tsx').explanation);
    // The stitches lit are the ones the data names, by their titles.
    const titles = SPECS.flatMap((s) => s.tests.map((t) => `${s.file} › ${t}`));
    const lit = await page.locator('.stitch.is-selected title').allTextContents();
    expect(lit.sort()).toEqual((change('src/components/size-guide-button.tsx').selected as number[]).map((i) => titles[i]).sort());
  });

  test('a lockfile change runs everything; a README change runs only the smoke test and its setup', async ({ page }) => {
    await page.goto('/');
    const selected = page.getByTestId('selected-count');
    await page.getByLabel('package-lock.json').check();
    await expect(selected).toHaveText(String(TOTAL));
    await expect(page.locator('.swatch-why')).toContainText('Everything runs');
    await page.getByLabel('README.md').check();
    await expect(selected).toHaveText('2');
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
