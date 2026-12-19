// Shared test helpers: products the tests use, a signed-in session, and shortcuts that set up
// state without going through the UI the test isn't about.

import { expect, type Page } from '@playwright/test';

type Line = { id: string; name: string; price: number; qty: number };

export const surfRod = { id: 'surf-rod-12', name: 'Surf rod, 12 ft', price: 189 };
export const riverRod = { id: 'river-rod-7', name: 'River rod, 7 ft', price: 79 };
export const spinReel = { id: 'spin-reel-3000', name: 'Spinning reel 3000', price: 72 };
export const spoon = { id: 'silver-spoon', name: 'Silver spoon', price: 6 };
export const braid = { id: 'braid-20', name: 'Braided line, 20 lb', price: 24 };

/** The session the setup project saves after signing in. */
export const SIGNED_IN = 'playwright/.auth/angler.json';
export const ACCOUNT = { email: 'rae@example.com', password: 'reel-em-in' };

/**
 * Puts values in localStorage before the app loads, on the first document only, so a later
 * reload sees what the test did since.
 */
export async function seedStorage(page: Page, values: Record<string, unknown>) {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem('seeded')) return;
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    sessionStorage.setItem('seeded', '1');
  }, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, JSON.stringify(v)])));
}

/** Starts the test with these lines in the cart, without going through the product pages. */
export async function seedCart(page: Page, lines: Line[]) {
  await seedStorage(page, { 'tackle-cart': lines });
}

/** Opens a product page and adds it to the cart through the UI. */
export async function addToCartFrom(page: Page, productId: string, qty = 1) {
  await page.goto(`/p/${productId}`);
  for (let i = 1; i < qty; i++) await page.click('#qty-up');
  await page.click('#add-to-cart');
  await expect(page.locator('#added')).toHaveText(`Added ${qty} to your cart.`);
}
