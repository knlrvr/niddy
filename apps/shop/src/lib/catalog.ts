// The shop's stock. Only server components and route handlers read this module, so it never
// ships to the browser.

export type Product = {
  id: string;
  name: string;
  category: string;
  brand: string;
  price: number;
  /** Sale price, when the product is on the deals page. */
  deal?: number;
  blurb: string;
};
export type Category = { slug: string; name: string };
export type Brand = { slug: string; name: string; story: string };

export const categories: Category[] = [
  { slug: 'rods', name: 'Rods' },
  { slug: 'reels', name: 'Reels' },
  { slug: 'lures', name: 'Lures' },
  { slug: 'line', name: 'Line' },
];

export const brands: Brand[] = [
  { slug: 'driftline', name: 'Driftline', story: 'Surf gear from a family shop on the outer banks.' },
  { slug: 'kestrel', name: 'Kestrel', story: 'Light freshwater tackle, built for long days on small rivers.' },
  { slug: 'old-harbor', name: 'Old Harbor', story: 'Lures poured and painted by hand since 1971.' },
];

export const products: Product[] = [
  { id: 'surf-rod-12', name: 'Surf rod, 12 ft', category: 'rods', brand: 'driftline', price: 189, blurb: 'Long casts off the beach.' },
  { id: 'river-rod-7', name: 'River rod, 7 ft', category: 'rods', brand: 'kestrel', price: 94, deal: 79, blurb: 'Light and quick for trout.' },
  { id: 'spin-reel-3000', name: 'Spinning reel 3000', category: 'reels', brand: 'kestrel', price: 72, blurb: 'All-round reel for most rods.' },
  { id: 'baitcaster-mb', name: 'Baitcaster MB', category: 'reels', brand: 'driftline', price: 138, deal: 119, blurb: 'Tournament-grade drag.' },
  { id: 'silver-spoon', name: 'Silver spoon', category: 'lures', brand: 'old-harbor', price: 6, blurb: 'Flashes in murky water.' },
  { id: 'deep-diver', name: 'Deep diver crankbait', category: 'lures', brand: 'old-harbor', price: 11, blurb: 'Runs to 15 ft.' },
  { id: 'braid-20', name: 'Braided line, 20 lb', category: 'line', brand: 'driftline', price: 24, blurb: '300 yards, low stretch.' },
  { id: 'mono-8', name: 'Mono line, 8 lb', category: 'line', brand: 'kestrel', price: 9, deal: 7, blurb: 'Forgiving and cheap.' },
];

export function productsIn(slug: string): Product[] {
  return products.filter((p) => p.category === slug);
}

export function productsBy(brand: string): Product[] {
  return products.filter((p) => p.brand === brand);
}

export function findProduct(id: string): Product | undefined {
  return products.find((p) => p.id === id);
}

export function findCategory(slug: string): Category | undefined {
  return categories.find((c) => c.slug === slug);
}

export function findBrand(slug: string): Brand | undefined {
  return brands.find((b) => b.slug === slug);
}
