'use client';

import { useState } from 'react';
import { nearestStore } from '../lib/nearest-store';

type StoreRow = { id: string; name: string; state: string; postcode: string; hours: string };

export function StoreFinder({ stores }: { stores: StoreRow[] }) {
  const [state, setState] = useState('all');
  const [nearest, setNearest] = useState('');
  const shown = state === 'all' ? stores : stores.filter((s) => s.state === state);
  return (
    <section>
      <label>
        State{' '}
        <select id="store-state" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">All</option>
          <option value="ME">Maine</option>
          <option value="NC">North Carolina</option>
        </select>
      </label>
      <ul id="store-list">
        {shown.map((s) => (
          <li key={s.id}>
            {s.name} ({s.hours})
          </li>
        ))}
      </ul>
      <form
        id="nearest-form"
        onSubmit={(e) => {
          e.preventDefault();
          const postcode = String(new FormData(e.currentTarget).get('postcode') ?? '');
          const store = nearestStore(stores, postcode);
          setNearest(store ? `Nearest store: ${store.name}` : 'Enter a 5-digit postcode.');
        }}
      >
        <label>
          Your postcode <input name="postcode" id="nearest-postcode" />
        </label>
        <button type="submit">Find nearest</button>
      </form>
      <p id="nearest" role="status">
        {nearest}
      </p>
    </section>
  );
}
