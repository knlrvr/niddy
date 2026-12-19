import { notFound } from 'next/navigation';
import { FollowBrand } from '../../../components/follow-brand';
import { ProductGrid } from '../../../components/product-grid';
import { brands, findBrand, productsBy } from '../../../lib/catalog';

export function generateStaticParams() {
  return brands.map((b) => ({ slug: b.slug }));
}

export default async function BrandPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = findBrand(slug);
  if (!brand) notFound();
  return (
    <>
      <h1 id="brand-name">{brand.name}</h1>
      <p id="brand-story">{brand.story}</p>
      <FollowBrand slug={brand.slug} name={brand.name} />
      <ProductGrid products={productsBy(slug)} />
    </>
  );
}
