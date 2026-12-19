'use client';

import { useState } from 'react';
import { addToCart } from '../lib/cart-store';

type Item = { id: string; name: string; price: number; qty: number };

export function ReorderButton({ orderId, items }: { orderId: string; items: Item[] }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Order ${orderId} again`}
      onClick={() => {
        for (const { qty, ...line } of items) addToCart(line, qty);
        setDone(true);
      }}
    >
      {done ? 'Added to cart' : 'Order again'}
    </button>
  );
}
