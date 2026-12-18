export function applyPromo(code: string, total: number): string {
  const discount = code === 'FISH10' ? 0.1 : 0;
  return `Promo applied: ${(total * (1 - discount)).toFixed(2)}`;
}
