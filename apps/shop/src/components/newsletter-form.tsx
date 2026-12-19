'use client';

import { useState } from 'react';

export function NewsletterForm() {
  const [message, setMessage] = useState('');
  return (
    <form
      id="newsletter"
      onSubmit={(e) => {
        e.preventDefault();
        const email = String(new FormData(e.currentTarget).get('email') ?? '');
        setMessage(/^\S+@\S+\.\S+$/.test(email) ? `Thanks! Tide reports go to ${email}.` : 'That email doesn’t look right.');
      }}
    >
      <label>
        Email <input name="email" id="newsletter-email" />
      </label>
      <button type="submit">Sign up</button>
      <p id="newsletter-message" role="status">
        {message}
      </p>
    </form>
  );
}
