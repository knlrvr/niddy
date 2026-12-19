import { test, expect } from 'niddy/playwright';

// The catalog API is read once for the whole file, and every test checks a page against it.
type ApiProduct = { id: string; name: string; category: string; price: number; deal?: number };
let catalog: ApiProduct[] = [];

test.beforeAll(async ({ request }) => {
  const response = await request.get('/api/products');
  expect(response.ok()).toBe(true);
  catalog = ((await response.json()) as { products: ApiProduct[] }).products;
});

const money = (n: number) => `$${n.toFixed(2)}`;

for (const category of ['rods', 'reels', 'lures']) {
  test(`the ${category} page matches the catalog API`, async ({ page }) => {
    const expected = catalog.filter((p) => p.category === category);
    await page.goto(`/c/${category}`);
    await expect(page.locator('#product-list li')).toHaveText(expected.map((p) => `${p.name} ${money(p.price)}`));
  });
}

test('every deal on the product page matches the catalog API', async ({ page }) => {
  for (const p of catalog.filter((p) => p.deal !== undefined)) {
    await page.goto(`/p/${p.id}`);
    await expect(page.locator('#product-price')).toContainText(money(p.deal!));
  }
});
