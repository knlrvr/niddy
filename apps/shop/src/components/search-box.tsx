'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { formatPrice } from '../lib/money';
import { searchProducts, type Searchable } from '../lib/search';

type Item = Searchable & { price: number };

// The query lives in the URL (?q=), so a search can be linked and survives a reload.
export function SearchBox({ products }: { products: Item[] }) {
  const query = useSearchParams().get('q') ?? '';
  const router = useRouter();
  const pathname = usePathname();
  const results = searchProducts(products, query);
  const setQuery = (q: string) => router.replace(q ? `${pathname}?q=${encodeURIComponent(q)}` : pathname);
  return (
    <section>
      <label>
        Search <input id="search-input" type="search" defaultValue={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <button type="button" id="search-clear" onClick={() => setQuery('')}>
        Clear
      </button>
      {query && results.length === 0 && <p id="search-empty">No tackle matches “{query}”.</p>}
      <ul id="search-results">
        {results.map((p) => (
          <li key={p.id}>
            <Link href={`/p/${p.id}`}>{p.name}</Link> {formatPrice(p.price)}
          </li>
        ))}
      </ul>
    </section>
  );
}
