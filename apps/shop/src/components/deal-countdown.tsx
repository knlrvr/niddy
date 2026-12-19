'use client';

import { useEffect, useState } from 'react';
import { timeLeft } from '../lib/countdown';

export function DealCountdown({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return <p id="deal-countdown">{now === null ? '' : `Deals end in ${timeLeft(Date.parse(endsAt), now)}`}</p>;
}
