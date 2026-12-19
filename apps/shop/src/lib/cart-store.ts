'use client';
// The cart lives in localStorage, so it survives reloads and full-page navigations.

import { useSyncExternalStore } from 'react';

export type CartLine = { id: string; name: string; price: number; qty: number };

const KEY = 'tackle-cart';
const listeners = new Set<() => void>();
const EMPTY: CartLine[] = [];
let cached: { raw: string | null; lines: CartLine[] } = { raw: null, lines: EMPTY };

function read(): CartLine[] {
  const raw = localStorage.getItem(KEY);
  if (raw !== cached.raw) cached = { raw, lines: raw ? (JSON.parse(raw) as CartLine[]) : EMPTY };
  return cached.lines;
}

function write(lines: CartLine[]) {
  localStorage.setItem(KEY, JSON.stringify(lines));
  listeners.forEach((l) => l());
}

export function addToCart(line: Omit<CartLine, 'qty'>, qty: number) {
  const lines = read();
  const existing = lines.find((l) => l.id === line.id);
  write(existing ? lines.map((l) => (l.id === line.id ? { ...l, qty: l.qty + qty } : l)) : [...lines, { ...line, qty }]);
}

export function removeFromCart(id: string) {
  write(read().filter((l) => l.id !== id));
}

export function clearCart() {
  write([]);
}

export function useCart(): CartLine[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => EMPTY,
  );
}
