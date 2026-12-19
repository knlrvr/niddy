// Loaded with import() only when someone opens the reel size guide.

const lineByReel: Record<string, string> = {
  'spin-reel-3000': '8 to 12 lb mono',
  'baitcaster-mb': '12 to 20 lb braid',
};

export function recommendedLine(productId: string): string {
  return lineByReel[productId] ?? 'Ask in store';
}
