'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  return (
    <form
      id="login"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const response = await fetch('/api/login', {
          method: 'POST',
          body: JSON.stringify({ email: data.get('email'), password: data.get('password') }),
        });
        if (response.ok) {
          router.push('/account');
          router.refresh();
        } else {
          setError(((await response.json()) as { error: string }).error);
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
