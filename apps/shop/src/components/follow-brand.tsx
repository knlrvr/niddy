'use client';

import { localList } from '../lib/local-list';

const follows = localList('tackle-follows');

export function FollowBrand({ slug, name }: { slug: string; name: string }) {
  const following = follows.use().includes(slug);
  return (
    <button type="button" id="follow-brand" aria-pressed={following} onClick={() => (following ? follows.remove(slug) : follows.add(slug))}>
      {following ? `Following ${name}` : `Follow ${name}`}
    </button>
  );
}
