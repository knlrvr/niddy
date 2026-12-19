'use client';

import { compareTray } from '../lib/compare-store';
import { formatPrice } from '../lib/money';

type Row = { id: string; name: string; price: number; brand: string; category: string };

export function CompareTable({ products }: { products: Row[] }) {
  const ids = compareTray.use();
  const rows = ids.map((id) => products.find((p) => p.id === id)).filter((p): p is Row => Boolean(p));
  if (rows.length === 0) return <p id="compare-empty">Pick products to compare from their pages.</p>;
  return (
    <table id="compare-table">
      <thead>
        <tr>
          <th>Product</th>
          <th>Price</th>
          <th>Brand</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id}>
            <td>{p.name}</td>
            <td>{formatPrice(p.price)}</td>
            <td>{p.brand}</td>
            <td>
              <button type="button" aria-label={`Stop comparing ${p.name}`} onClick={() => compareTray.remove(p.id)}>
                Remove
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
