'use client';

import { useRouter } from 'next/navigation';

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      id="sign-out"
      onClick={async () => {
        await fetch('/api/logout', { method: 'POST' });
        router.push('/account/login');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
