import { notFound } from 'next/navigation';
import { ProductGrid } from '../../../components/product-grid';
import { categories, findCategory, productsIn } from '../../../lib/catalog';

export function generateStaticParams() {
  return categories.map((c) => ({ slug: c.slug }));
}

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = findCategory(slug);
  if (!category) notFound();
  return (
    <>
      <h1 id="category-title">{category.name}</h1>
      <ProductGrid products={productsIn(slug)} />
    </>
  );
}
