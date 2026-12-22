'use client';

import { useState } from 'react';
import { checkGiftCard } from '../lib/api';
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
        const reply = await checkGiftCard(code);
        setResult(reply.ok ? `Balance: ${formatPrice(reply.balance)}` : reply.error);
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
