/** Returns are accepted within 30 days of delivery. */
export function returnWindowOpen(deliveredOn: string, today: string): boolean {
  const days = (Date.parse(today) - Date.parse(deliveredOn)) / 86_400_000;
  return days >= 0 && days <= 30;
}
