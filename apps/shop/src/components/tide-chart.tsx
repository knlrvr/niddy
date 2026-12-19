'use client';

import { highTides } from '../lib/tides-model';

export function TideChart({ spot, date }: { spot: string; date: string }) {
  const tides = highTides(spot, date);
  return (
    <section id="tide-chart">
      <h2>High tides on {date}</h2>
      <ul id="tide-times">
        {tides.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </section>
  );
}
