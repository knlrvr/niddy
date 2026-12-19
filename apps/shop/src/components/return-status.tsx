'use client';

import { useState } from 'react';

export function ReturnStatus() {
  const [status, setStatus] = useState('');
  return (
    <form
      id="return-lookup"
      onSubmit={async (e) => {
        e.preventDefault();
        const id = String(new FormData(e.currentTarget).get('returnId') ?? '').trim();
        const response = await fetch(`/api/returns/${encodeURIComponent(id)}`);
        const body = (await response.json()) as { status?: string; orderId?: string; error?: string };
        setStatus(response.ok ? `Return ${id} for order ${body.orderId}: ${body.status}` : (body.error ?? 'Something went wrong.'));
      }}
    >
      <label>
        Return number <input name="returnId" id="return-id" />
      </label>
      <button type="submit">Check status</button>
      <p id="return-status" role="status">
        {status}
      </p>
    </form>
  );
}
