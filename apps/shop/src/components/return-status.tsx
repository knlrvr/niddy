'use client';

import { useState } from 'react';
import { returnStatus } from '../lib/api';

export function ReturnStatus() {
  const [status, setStatus] = useState('');
  return (
    <form
      id="return-lookup"
      onSubmit={async (e) => {
        e.preventDefault();
        const id = String(new FormData(e.currentTarget).get('returnId') ?? '').trim();
        const reply = await returnStatus(id);
        setStatus(reply.ok ? `Return ${id} for order ${reply.orderId}: ${reply.status}` : reply.error);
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
