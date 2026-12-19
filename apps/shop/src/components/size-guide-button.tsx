'use client';

import { useState } from 'react';

// The size guide's code loads with import() on the first click, as its own chunk.
export function SizeGuideButton({ productId }: { productId: string }) {
  const [line, setLine] = useState('');
  return (
    <p>
      <button
        type="button"
        id="size-guide"
        onClick={async () => {
          const { recommendedLine } = await import('../lib/size-guide');
          setLine(`Recommended line: ${recommendedLine(productId)}`);
        }}
      >
        Line size guide
      </button>{' '}
      <span id="size-guide-answer">{line}</span>
    </p>
  );
}
