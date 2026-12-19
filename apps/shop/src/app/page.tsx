import Link from 'next/link';
import { NewsletterForm } from '../components/newsletter-form';
import { products } from '../lib/catalog';
import { formatPrice } from '../lib/money';

export default function Home() {
  const featured = products.filter((p) => ['surf-rod-12', 'baitcaster-mb'].includes(p.id));
  return (
    <>
      <h1 id="welcome">Welcome to the Tackle Shop</h1>
      <ul id="featured">
        {featured.map((p) => (
          <li key={p.id}>
            <Link href={`/p/${p.id}`}>{p.name}</Link> {formatPrice(p.price)}
          </li>
        ))}
      </ul>
      <NewsletterForm />
    </>
  );
}
