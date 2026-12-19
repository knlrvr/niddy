'use client';

import { wishlist } from '../lib/wishlist-store';

export function WishlistButton({ id }: { id: string }) {
  const saved = wishlist.use().includes(id);
  return (
    <button type="button" id="wishlist-toggle" aria-pressed={saved} onClick={() => (saved ? wishlist.remove(id) : wishlist.add(id))}>
      {saved ? 'Saved to wishlist' : 'Save to wishlist'}
    </button>
  );
}
