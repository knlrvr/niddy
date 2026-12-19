// A toy tide model: two high tides a day, shifting about 50 minutes each day. Only the tide chart
// uses it, and the chart loads with next/dynamic after someone plans a trip.

const spots: Record<string, number> = { portland: 312, hatteras: 47, 'bar-harbor': 355 };

/** High tides on the date, as "HH:MM", for a known spot. */
export function highTides(spot: string, date: string): string[] {
  const base = spots[spot];
  if (base === undefined || Number.isNaN(Date.parse(date))) return [];
  const day = Math.floor(Date.parse(date) / 86_400_000);
  const first = (base + day * 50) % 745;
  return [first, first + 745].filter((m) => m < 1440).map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
}
