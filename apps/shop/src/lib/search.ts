export type Searchable = { id: string; name: string; blurb: string };

/** Products whose name or blurb contains every word of the query, case ignored. */
export function searchProducts<T extends Searchable>(items: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return items.filter((p) => {
    const text = `${p.name} ${p.blurb}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
