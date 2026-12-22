'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { signIn } from '../lib/api';

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  return (
    <form
      id="login"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const reply = await signIn(String(data.get('email') ?? ''), String(data.get('password') ?? ''));
        if (reply.ok) {
          router.push('/account');
          router.refresh();
        } else {
          setError(reply.error);
        }
      }}
    >
      <label>
        Email <input name="email" id="login-email" />
      </label>
      <label>
        Password <input name="password" id="login-password" type="password" />
      </label>
      <button type="submit">Sign in</button>
      <p id="login-error" role="alert">
        {error}
      </p>
    </form>
  );
}
