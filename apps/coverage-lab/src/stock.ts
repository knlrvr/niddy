// The page asks its service worker for stock levels. The service worker answers /api/stock
// itself, running app code (src/sw/stock.ts) that the page never loads.

async function controlled(): Promise<void> {
  if (navigator.serviceWorker.controller) return;
  await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
}

async function showStock(): Promise<void> {
  await navigator.serviceWorker.register('/sw.js', { type: 'module', scope: '/' });
  await controlled();
  const response = await fetch('/api/stock?sku=reel-200');
  const { inStock } = (await response.json()) as { inStock: number };
  document.getElementById('stock')!.textContent = String(inStock);
}

void showStock();
