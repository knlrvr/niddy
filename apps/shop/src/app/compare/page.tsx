import { CompareTable } from '../../components/compare-table';
import { findBrand, products } from '../../lib/catalog';

export default function ComparePage() {
  const rows = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.deal ?? p.price,
    brand: findBrand(p.brand)?.name ?? p.brand,
    category: p.category,
  }));
  return (
    <>
      <h1>Compare</h1>
      <CompareTable products={rows} />
    </>
  );
}
