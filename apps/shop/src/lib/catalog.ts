// The shop's stock. Only server components read this module, so it never ships to the browser.

export type Product = { id: string; name: string; category: string; price: number; blurb: string };
export type Category = { slug: string; name: string };

export const categories: Category[] = [
  { slug: 'rods', name: 'Rods' },
  { slug: 'reels', name: 'Reels' },
  { slug: 'lures', name: 'Lures' },
];

export const products: Product[] = [
  { id: 'surf-rod-12', name: 'Surf rod, 12 ft', category: 'rods', price: 189, blurb: 'Long casts off the beach.' },
  { id: 'river-rod-7', name: 'River rod, 7 ft', category: 'rods', price: 94, blurb: 'Light and quick for trout.' },
  { id: 'spin-reel-3000', name: 'Spinning reel 3000', category: 'reels', price: 72, blurb: 'All-round reel for most rods.' },
  { id: 'baitcaster-mb', name: 'Baitcaster MB', category: 'reels', price: 138, blurb: 'Tournament-grade drag.' },
  { id: 'silver-spoon', name: 'Silver spoon', category: 'lures', price: 6, blurb: 'Flashes in murky water.' },
  { id: 'deep-diver', name: 'Deep diver crankbait', category: 'lures', price: 11, blurb: 'Runs to 15 ft.' },
];

export function productsIn(slug: string): Product[] {
  return products.filter((p) => p.category === slug);
}

export function findProduct(id: string): Product | undefined {
  return products.find((p) => p.id === id);
}

export function findCategory(slug: string): Category | undefined {
  return categories.find((c) => c.slug === slug);
}
