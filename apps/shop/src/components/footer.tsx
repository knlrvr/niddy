import Link from 'next/link';

// A server component: plain links, no JavaScript of its own.
export function Footer() {
  return (
    <footer>
      <nav aria-label="Help">
        <Link href="/faq" id="foot-faq">
          FAQ
        </Link>{' '}
        <Link href="/contact" id="foot-contact">
          Contact
        </Link>{' '}
        <Link href="/returns" id="foot-returns">
          Returns
        </Link>{' '}
        <Link href="/stores" id="foot-stores">
          Stores
        </Link>{' '}
        <Link href="/gift-cards" id="foot-gift-cards">
          Gift cards
        </Link>{' '}
        <Link href="/trip-planner" id="foot-trip-planner">
          Trip planner
        </Link>
      </nav>
    </footer>
  );
}
