import type { CartLine } from './cart-store';

/** Orders of $100 or more ship free; others pay a flat $8.50. */
export function cartTotals(lines: CartLine[]) {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  const shipping = subtotal === 0 || subtotal >= 100 ? 0 : 8.5;
  return { subtotal, shipping, total: subtotal + shipping };
}
