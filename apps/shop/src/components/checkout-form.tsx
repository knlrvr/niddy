'use client';

import { useState } from 'react';
import { clearCart, useCart } from '../lib/cart-store';
import { formatPrice } from '../lib/money';
import { cartTotals } from '../lib/totals';
import { validateShipping } from '../lib/validate';

export function CheckoutForm() {
  const lines = useCart();
  const [errors, setErrors] = useState<string[]>([]);
  const [placed, setPlaced] = useState('');
  if (placed) return <p id="order-placed">{placed}</p>;
  if (lines.length === 0) return <p id="checkout-empty">Your cart is empty. Add something before checking out.</p>;
  return (
    <form
      id="checkout"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const form = { name: String(data.get('name') ?? ''), email: String(data.get('email') ?? ''), postcode: String(data.get('postcode') ?? '') };
        const problems = validateShipping(form);
        setErrors(problems);
        if (problems.length === 0) {
          setPlaced(`Order placed for ${form.name}: ${formatPrice(cartTotals(lines).total)}.`);
          clearCart();
        }
      }}
    >
      <p id="order-total">Total: {formatPrice(cartTotals(lines).total)}</p>
      <label>
        Name <input name="name" id="name" />
      </label>
      <label>
        Email <input name="email" id="email" />
      </label>
      <label>
        Postcode <input name="postcode" id="postcode" />
      </label>
      <button type="submit">Place order</button>
      <ul id="errors">
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </form>
  );
}
