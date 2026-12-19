'use client';

import Link from 'next/link';
import { addToCart } from '../lib/cart-store';
import { formatPrice } from '../lib/money';
import { wishlist } from '../lib/wishlist-store';

type Item = { id: string; name: string; price: number };

export function WishlistView({ products }: { products: Item[] }) {
  const items = wishlist
    .use()
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is Item => Boolean(p));
  if (items.length === 0) return <p id="wishlist-empty">Nothing saved yet.</p>;
  return (
    <ul id="wishlist-items">
      {items.map((p) => (
        <li key={p.id}>
          <Link href={`/p/${p.id}`}>{p.name}</Link> {formatPrice(p.price)}{' '}
          <button
            type="button"
            aria-label={`Move ${p.name} to cart`}
            onClick={() => {
              addToCart({ id: p.id, name: p.name, price: p.price }, 1);
              wishlist.remove(p.id);
            }}
          >
            Move to cart
          </button>{' '}
          <button type="button" aria-label={`Remove ${p.name}`} onClick={() => wishlist.remove(p.id)}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
