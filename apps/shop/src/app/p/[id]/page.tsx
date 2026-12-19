import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AddToCart } from '../../../components/add-to-cart';
import { CompareToggle } from '../../../components/compare-toggle';
import { SizeGuideButton } from '../../../components/size-guide-button';
import { WishlistButton } from '../../../components/wishlist-button';
import { findBrand, findProduct, products } from '../../../lib/catalog';
import { formatPrice } from '../../../lib/money';

export function generateStaticParams() {
  return products.map((p) => ({ id: p.id }));
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = findProduct(id);
  if (!product) notFound();
  const brand = findBrand(product.brand);
  const price = product.deal ?? product.price;
  return (
    <>
      <h1 id="product-name">{product.name}</h1>
      <p id="product-price">
        {formatPrice(price)}
        {product.deal !== undefined && <s> {formatPrice(product.price)}</s>}
      </p>
      {brand && (
        <p>
          By{' '}
          <Link href={`/brands/${brand.slug}`} id="product-brand">
            {brand.name}
          </Link>
        </p>
      )}
      <p>{product.blurb}</p>
      <AddToCart id={product.id} name={product.name} price={price} />
      <WishlistButton id={product.id} />
      <CompareToggle id={product.id} />
      {product.category === 'reels' && <SizeGuideButton productId={product.id} />}
    </>
  );
}
