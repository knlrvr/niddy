// A made-up sign-in: one account, one password, and a cookie holding the angler's name.
// Server-only: route handlers and server components read it.

import { cookies } from 'next/headers';

export const SESSION_COOKIE = 'angler';
export const ACCOUNT = { email: 'rae@example.com', password: 'reel-em-in', name: 'Rae' };

export async function signedInAs(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}
