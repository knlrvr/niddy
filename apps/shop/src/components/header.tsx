import Link from 'next/link';
import { categories } from '../lib/catalog';
import { CartBadge } from './cart-badge';

// A server component: only CartBadge ships JavaScript to the browser.
export function Header() {
  return (
    <header>
      <Link href="/" id="logo">
        Tackle Shop
      </Link>
      <nav aria-label="Main">
        {categories.map((c) => (
          <Link key={c.slug} href={`/c/${c.slug}`} id={`nav-${c.slug}`}>
            {c.name}
          </Link>
        ))}
        <Link href="/account" id="nav-account">
          Account
        </Link>
        <Link href="/cart" id="nav-cart">
          Cart <CartBadge />
        </Link>
      </nav>
    </header>
  );
}
