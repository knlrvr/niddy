import type { Page } from '@playwright/test';

type Line = { id: string; name: string; price: number; qty: number };

/** Starts the test with these lines in the cart, without going through the product pages. */
export async function seedCart(page: Page, lines: Line[]) {
  await page.addInitScript((value) => {
    // Only on the first document, so a later reload sees what the test did since.
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('tackle-cart', value);
      sessionStorage.setItem('seeded', '1');
    }
  }, JSON.stringify(lines));
}

export const surfRod = { id: 'surf-rod-12', name: 'Surf rod, 12 ft', price: 189 };
export const spoon = { id: 'silver-spoon', name: 'Silver spoon', price: 6 };
