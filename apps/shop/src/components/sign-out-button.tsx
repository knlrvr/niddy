'use client';

import { useRouter } from 'next/navigation';
import { signOut } from '../lib/api';

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      id="sign-out"
      onClick={async () => {
        await signOut();
        router.push('/account/login');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
