'use client';

import { useState } from 'react';

const tabs = {
  orders: 'No orders yet. Your first cast is waiting.',
  settings: 'Email me tide reports: off',
} as const;

export function AccountTabs() {
  const [tab, setTab] = useState<keyof typeof tabs>('orders');
  return (
    <section>
      <div role="tablist">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
          <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === 'orders' ? 'Orders' : 'Settings'}
          </button>
        ))}
      </div>
      <p id="tab-panel" role="tabpanel">
        {tabs[tab]}
      </p>
    </section>
  );
}
