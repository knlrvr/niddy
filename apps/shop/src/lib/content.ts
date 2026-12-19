// Guides, stores and FAQs. Read by server components; the client components that need some of it
// get it as props.

export type Guide = { slug: string; title: string; topic: 'surf' | 'river' | 'gear'; body: string[]; productId: string };
export type Store = { id: string; name: string; state: string; postcode: string; hours: string };
export type Faq = { id: string; question: string; answer: string };

export const guides: Guide[] = [
  {
    slug: 'first-surf-cast',
    title: 'Your first surf cast',
    topic: 'surf',
    body: ['Face the water with your feet apart.', 'Load the rod behind you and follow through high.'],
    productId: 'surf-rod-12',
  },
  {
    slug: 'reading-a-river',
    title: 'Reading a river',
    topic: 'river',
    body: ['Trout hold where fast water meets slow.', 'Fish the seams, not the middle.'],
    productId: 'river-rod-7',
  },
  {
    slug: 'spooling-braid',
    title: 'Spooling braided line',
    topic: 'gear',
    body: ['Start with a mono backing so the braid grips the spool.', 'Keep tension on the line as you wind.'],
    productId: 'braid-20',
  },
];

export const stores: Store[] = [
  { id: 'portland', name: 'Portland Wharf', state: 'ME', postcode: '04101', hours: '7am to 6pm' },
  { id: 'bar-harbor', name: 'Bar Harbor', state: 'ME', postcode: '04609', hours: '6am to 4pm' },
  { id: 'hatteras', name: 'Hatteras Point', state: 'NC', postcode: '27943', hours: '5am to 8pm' },
  { id: 'asheville', name: 'Asheville River', state: 'NC', postcode: '28801', hours: '8am to 5pm' },
];

export const faqs: Faq[] = [
  { id: 'shipping', question: 'How much is shipping?', answer: 'Free over $100, otherwise $8.50.' },
  { id: 'returns', question: 'Can I return something?', answer: 'Yes, within 30 days of delivery.' },
  { id: 'licenses', question: 'Do you sell fishing licenses?', answer: 'In store only, at every location.' },
];

export function findGuide(slug: string): Guide | undefined {
  return guides.find((g) => g.slug === slug);
}

/** Orders for the signed-in account. One made-up angler, so these are fixed. */
export const orders = [
  { id: 'A1042', placed: '2026-11-02', items: [{ id: 'silver-spoon', name: 'Silver spoon', price: 6, qty: 4 }] },
  { id: 'A1077', placed: '2026-12-01', items: [{ id: 'braid-20', name: 'Braided line, 20 lb', price: 24, qty: 1 }] },
];
