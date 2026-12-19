'use client';

import { useCart } from '../lib/cart-store';

export function CartBadge() {
  const count = useCart().reduce((n, l) => n + l.qty, 0);
  return <span id="cart-count">({count})</span>;
}
