export function formatPrice(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function cartTotal(items: number[]): number {
  return items.reduce((sum, item) => sum + item, 0);
}
