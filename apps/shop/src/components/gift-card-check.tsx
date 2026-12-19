'use client';

import { useState } from 'react';
import { formatPrice } from '../lib/money';

export function GiftCardCheck() {
  const [result, setResult] = useState('');
  return (
    <form
      id="gift-card"
      onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
        if (!code) return setResult('Enter the code on the back of your card.');
        const response = await fetch(`/api/gift-card?code=${encodeURIComponent(code)}`);
        const body = (await response.json()) as { balance?: number; error?: string };
        setResult(response.ok ? `Balance: ${formatPrice(body.balance ?? 0)}` : (body.error ?? 'Something went wrong.'));
      }}
    >
      <label>
        Card code <input name="code" id="gift-code" />
      </label>
      <button type="submit">Check balance</button>
      <p id="gift-result" role="status">
        {result}
      </p>
    </form>
  );
}
