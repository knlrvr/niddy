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
        <Link href="/deals" id="nav-deals">
          Deals
        </Link>
        <Link href="/brands" id="nav-brands">
          Brands
        </Link>
        <Link href="/guides" id="nav-guides">
          Guides
        </Link>
        <Link href="/search" id="nav-search">
          Search
        </Link>
        <Link href="/compare" id="nav-compare">
          Compare
        </Link>
        <Link href="/wishlist" id="nav-wishlist">
          Wishlist
        </Link>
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
