'use client';

import { useState } from 'react';
import { returnWindowOpen } from '../lib/returns';

export function ReturnsForm() {
  const [message, setMessage] = useState('');
  return (
    <form
      id="return-request"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const orderId = String(data.get('orderId') ?? '').trim();
        const delivered = String(data.get('delivered') ?? '');
        const reason = String(data.get('reason') ?? '');
        if (!orderId || !reason) return setMessage('Enter the order number and a reason.');
        const today = new Date().toISOString().slice(0, 10);
        if (!returnWindowOpen(delivered, today)) return setMessage('Returns close 30 days after delivery.');
        const response = await fetch('/api/returns', { method: 'POST', body: JSON.stringify({ orderId, reason }) });
        const body = (await response.json()) as { id?: string; error?: string };
        setMessage(response.ok ? `Return ${body.id} received.` : (body.error ?? 'Something went wrong.'));
      }}
    >
      <label>
        Order number <input name="orderId" id="return-order" />
      </label>
      <label>
        Delivered on <input name="delivered" id="return-delivered" type="date" />
      </label>
      <label>
        Reason{' '}
        <select name="reason" id="return-reason" defaultValue="">
          <option value="">Choose…</option>
          <option value="wrong-size">Wrong size</option>
          <option value="damaged">Arrived damaged</option>
        </select>
      </label>
      <button type="submit">Request return</button>
      <p id="return-message" role="status">
        {message}
      </p>
    </form>
  );
}
