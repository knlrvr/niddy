const depots: Record<string, string> = { north: 'Harbour Street', south: 'Mill Lane' };

export function depotFor(region: string): string {
  return depots[region] ?? 'ask us';
}
