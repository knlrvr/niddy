const perAngler = 85;

export function halfDayRate(anglers: number): string {
  const total = anglers <= 2 ? perAngler * 2 : perAngler * anglers * 0.9;
  return `$${total.toFixed(0)}`;
}
