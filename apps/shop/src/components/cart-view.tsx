'use client';

import Link from 'next/link';
import { removeFromCart, useCart } from '../lib/cart-store';
import { formatPrice } from '../lib/money';
import { cartTotals } from '../lib/totals';

export function CartView() {
  const lines = useCart();
  if (lines.length === 0) return <p id="cart-empty">Your cart is empty.</p>;
  const { subtotal, shipping, total } = cartTotals(lines);
  return (
    <section>
      <ul id="cart-lines">
        {lines.map((l) => (
          <li key={l.id}>
            {l.name} × {l.qty} <span>{formatPrice(l.price * l.qty)}</span>{' '}
            <button type="button" aria-label={`Remove ${l.name}`} onClick={() => removeFromCart(l.id)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <dl>
        <dt>Subtotal</dt>
        <dd id="subtotal">{formatPrice(subtotal)}</dd>
        <dt>Shipping</dt>
        <dd id="shipping">{shipping === 0 ? 'Free' : formatPrice(shipping)}</dd>
        <dt>Total</dt>
        <dd id="total">{formatPrice(total)}</dd>
      </dl>
      <Link href="/checkout" id="to-checkout">
        Check out
      </Link>
    </section>
  );
}
