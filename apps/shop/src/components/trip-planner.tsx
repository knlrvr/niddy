'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';

// The chart and its tide model load with next/dynamic, only once a trip is planned.
const TideChart = dynamic(() => import('./tide-chart').then((m) => m.TideChart), {
  ssr: false,
  loading: () => <p id="tide-loading">Loading tides…</p>,
});

export function TripPlanner() {
  const [trip, setTrip] = useState<{ spot: string; date: string } | null>(null);
  const [error, setError] = useState('');
  return (
    <section>
      <form
        id="trip"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const spot = String(data.get('spot') ?? '');
          const date = String(data.get('date') ?? '');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            setTrip(null);
            setError('Pick a date.');
            return;
          }
          setError('');
          setTrip({ spot, date });
        }}
      >
        <label>
          Spot{' '}
          <select name="spot" id="trip-spot" defaultValue="portland">
            <option value="portland">Portland</option>
            <option value="bar-harbor">Bar Harbor</option>
            <option value="hatteras">Hatteras</option>
          </select>
        </label>
        <label>
          Date <input name="date" id="trip-date" type="date" />
        </label>
        <button type="submit">Plan trip</button>
      </form>
      <p id="trip-error" role="alert">
        {error}
      </p>
      {trip && <TideChart spot={trip.spot} date={trip.date} />}
    </section>
  );
}
