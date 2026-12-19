'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Product } from '../lib/catalog';
import { formatPrice } from '../lib/money';

type Sort = 'featured' | 'price-asc' | 'price-desc';

export function ProductGrid({ products }: { products: Product[] }) {
  const [sort, setSort] = useState<Sort>('featured');
  const shown =
    sort === 'featured' ? products : [...products].sort((a, b) => (sort === 'price-asc' ? a.price - b.price : b.price - a.price));
  return (
    <section>
      <label>
        Sort{' '}
        <select id="sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="featured">Featured</option>
          <option value="price-asc">Price, low to high</option>
          <option value="price-desc">Price, high to low</option>
        </select>
      </label>
      <ul id="product-list">
        {shown.map((p) => (
          <li key={p.id}>
            <Link href={`/p/${p.id}`}>{p.name}</Link> <span className="price">{formatPrice(p.price)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
