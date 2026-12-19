import Link from 'next/link';
import { brands } from '../../lib/catalog';

export default function BrandsPage() {
  return (
    <>
      <h1>Brands</h1>
      <ul id="brand-list">
        {brands.map((b) => (
          <li key={b.slug}>
            <Link href={`/brands/${b.slug}`}>{b.name}</Link>
          </li>
        ))}
      </ul>
    </>
  );
}
