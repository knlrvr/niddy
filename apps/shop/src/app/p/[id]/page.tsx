import { notFound } from 'next/navigation';
import { AddToCart } from '../../../components/add-to-cart';
import { SizeGuideButton } from '../../../components/size-guide-button';
import { findProduct, products } from '../../../lib/catalog';
import { formatPrice } from '../../../lib/money';

export function generateStaticParams() {
  return products.map((p) => ({ id: p.id }));
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = findProduct(id);
  if (!product) notFound();
  return (
    <>
      <h1 id="product-name">{product.name}</h1>
      <p id="product-price">{formatPrice(product.price)}</p>
      <p>{product.blurb}</p>
      <AddToCart id={product.id} name={product.name} price={product.price} />
      {product.category === 'reels' && <SizeGuideButton productId={product.id} />}
    </>
  );
}
