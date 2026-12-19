import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GuideFeedback } from '../../../components/guide-feedback';
import { findProduct } from '../../../lib/catalog';
import { findGuide, guides } from '../../../lib/content';

export function generateStaticParams() {
  return guides.map((g) => ({ slug: g.slug }));
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = findGuide(slug);
  if (!guide) notFound();
  const product = findProduct(guide.productId);
  return (
    <article>
      <h1 id="guide-title">{guide.title}</h1>
      {guide.body.map((p) => (
        <p key={p}>{p}</p>
      ))}
      {product && (
        <p>
          Gear for this:{' '}
          <Link href={`/p/${product.id}`} id="guide-product">
            {product.name}
          </Link>
        </p>
      )}
      <GuideFeedback />
    </article>
  );
}
