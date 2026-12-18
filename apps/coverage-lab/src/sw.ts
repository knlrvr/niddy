// Service worker: a separate V8 isolate, started by the browser rather than the page. It takes
// control at once and answers /api/stock with app code.

import { stockFor } from './sw/stock';

declare const self: ServiceWorkerGlobalScope;

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname !== '/api/stock') return;
  const body = JSON.stringify({ inStock: stockFor(url.searchParams.get('sku') ?? '') });
  event.respondWith(new Response(body, { headers: { 'content-type': 'application/json' } }));
});
