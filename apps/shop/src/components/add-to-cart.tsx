'use client';

import { useState } from 'react';
import { addToCart } from '../lib/cart-store';
import { QuantityStepper } from './quantity-stepper';

export function AddToCart({ id, name, price }: { id: string; name: string; price: number }) {
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState('');
  return (
    <div>
      <QuantityStepper value={qty} onChange={setQty} />
      <button
        type="button"
        id="add-to-cart"
        onClick={() => {
          addToCart({ id, name, price }, qty);
          setAdded(`Added ${qty} to your cart.`);
        }}
      >
        Add to cart
      </button>
      <p id="added" role="status">
        {added}
      </p>
    </div>
  );
}
