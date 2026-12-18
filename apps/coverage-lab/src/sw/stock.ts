const shelves: Record<string, number> = { 'reel-200': 7, 'rod-9ft': 3 };

export function stockFor(sku: string): number {
  return shelves[sku] ?? 0;
}
