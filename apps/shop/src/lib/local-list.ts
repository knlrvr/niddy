'use client';
// A list of product IDs kept in localStorage, shared by the wishlist and the compare tray.

import { useSyncExternalStore } from 'react';

const EMPTY: string[] = [];

export function localList(key: string, limit = Infinity) {
  const listeners = new Set<() => void>();
  let cached: { raw: string | null; ids: string[] } = { raw: null, ids: EMPTY };

  const read = () => {
    const raw = localStorage.getItem(key);
    if (raw !== cached.raw) cached = { raw, ids: raw ? (JSON.parse(raw) as string[]) : EMPTY };
    return cached.ids;
  };
  const write = (ids: string[]) => {
    localStorage.setItem(key, JSON.stringify(ids));
    listeners.forEach((l) => l());
  };

  return {
    /** Adds the ID unless it's there already or the list is full. Returns whether it's in the list. */
    add(id: string): boolean {
      const ids = read();
      if (ids.includes(id)) return true;
      if (ids.length >= limit) return false;
      write([...ids, id]);
      return true;
    },
    remove(id: string) {
      write(read().filter((x) => x !== id));
    },
    use(): string[] {
      return useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        read,
        () => EMPTY,
      );
    },
  };
}
