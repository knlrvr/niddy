'use client';

import { useState } from 'react';
import { COMPARE_LIMIT, compareTray } from '../lib/compare-store';

export function CompareToggle({ id }: { id: string }) {
  const ids = compareTray.use();
  const [full, setFull] = useState(false);
  const inTray = ids.includes(id);
  return (
    <p>
      <button
        type="button"
        id="compare-toggle"
        aria-pressed={inTray}
        onClick={() => {
          if (inTray) compareTray.remove(id);
          else setFull(!compareTray.add(id));
        }}
      >
        {inTray ? 'Remove from compare' : 'Compare'}
      </button>{' '}
      <span id="compare-note">{full ? `You can compare up to ${COMPARE_LIMIT} products.` : ''}</span>
    </p>
  );
}
