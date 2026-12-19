import { Suspense } from 'react';
import { SearchBox } from '../../components/search-box';
import { products } from '../../lib/catalog';

export default function SearchPage() {
  const items = products.map(({ id, name, blurb, price, deal }) => ({ id, name, blurb, price: deal ?? price }));
  return (
    <>
      <h1>Search</h1>
      {/* SearchBox reads the query from the URL, which a static page only knows in the browser. */}
      <Suspense>
        <SearchBox products={items} />
      </Suspense>
    </>
  );
}
