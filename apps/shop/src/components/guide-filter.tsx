'use client';

import Link from 'next/link';
import { useState } from 'react';

type GuideLink = { slug: string; title: string; topic: string };
const topics = ['all', 'surf', 'river', 'gear'] as const;

export function GuideFilter({ guides }: { guides: GuideLink[] }) {
  const [topic, setTopic] = useState<(typeof topics)[number]>('all');
  const shown = topic === 'all' ? guides : guides.filter((g) => g.topic === topic);
  return (
    <section>
      <div role="group" aria-label="Topic">
        {topics.map((t) => (
          <button key={t} type="button" id={`topic-${t}`} aria-pressed={topic === t} onClick={() => setTopic(t)}>
            {t}
          </button>
        ))}
      </div>
      <ul id="guide-list">
        {shown.map((g) => (
          <li key={g.slug}>
            <Link href={`/guides/${g.slug}`}>{g.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
