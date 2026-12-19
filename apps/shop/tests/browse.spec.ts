import { test, expect } from 'niddy/playwright';

test('header link opens a category, client-side', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
  await page.click('#nav-rods');
  await expect(page.locator('#category-title')).toHaveText('Rods');
  await expect(page.locator('#product-list li')).toHaveCount(2);
});

test('sort a category by price', async ({ page }) => {
  await page.goto('/c/reels');
  await page.selectOption('#sort', 'price-desc');
  await expect(page.locator('#product-list li').first()).toContainText('Baitcaster MB');
  await page.selectOption('#sort', 'price-asc');
  await expect(page.locator('#product-list li').first()).toContainText('Spinning reel 3000');
});

test('open a product from its category', async ({ page }) => {
  await page.goto('/c/lures');
  await page.click('text=Deep diver crankbait');
  await expect(page.locator('#product-name')).toHaveText('Deep diver crankbait');
  await expect(page.locator('#product-price')).toHaveText('$11.00');
});

test('reel size guide loads its code on click', async ({ page }) => {
  await page.goto('/p/spin-reel-3000');
  await page.click('#size-guide');
  await expect(page.locator('#size-guide-answer')).toHaveText('Recommended line: 8 to 12 lb mono');
});

test('a rod page has no size guide', async ({ page }) => {
  await page.goto('/p/surf-rod-12');
  await expect(page.locator('#product-name')).toHaveText('Surf rod, 12 ft');
  await expect(page.locator('#size-guide')).toHaveCount(0);
});

test('back navigation returns to the category', async ({ page }) => {
  await page.goto('/c/rods');
  await page.click('text=River rod, 7 ft');
  await expect(page.locator('#product-name')).toHaveText('River rod, 7 ft');
  await page.goBack();
  await expect(page.locator('#category-title')).toHaveText('Rods');
});
