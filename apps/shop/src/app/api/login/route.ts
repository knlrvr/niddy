import { cookies } from 'next/headers';
import { ACCOUNT, SESSION_COOKIE } from '../../../lib/session';

export async function POST(request: Request) {
  const { email, password } = (await request.json()) as { email?: string; password?: string };
  if (email !== ACCOUNT.email || password !== ACCOUNT.password) {
    return Response.json({ error: 'That email and password don’t match.' }, { status: 401 });
  }
  (await cookies()).set(SESSION_COOKIE, ACCOUNT.name, { httpOnly: true, sameSite: 'lax', path: '/' });
  return Response.json({ name: ACCOUNT.name });
}
