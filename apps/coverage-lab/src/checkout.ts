import { renderHeader } from './components/header';
import { cartTotal, formatPrice } from './lib/price';

renderHeader(document.getElementById('header')!, 'Checkout');
const subtotal = cartTotal([129.99, 14.49]);
document.getElementById('subtotal')!.textContent = formatPrice(subtotal);

// Tax is computed in a dedicated web worker: a separate V8 isolate from the page.
// It's a classic worker, Vite's default, not a module: see tests/worker-gc.spec.ts.
const worker = new Worker(new URL('./workers/tax-worker.ts', import.meta.url));
worker.onmessage = (event: MessageEvent<number>) => {
  document.getElementById('tax')!.textContent = formatPrice(event.data);
};
worker.postMessage(subtotal);

// Ends the worker for good: whatever it ran since niddy last read it can't be read any more.
document.getElementById('stop-tax')!.addEventListener('click', () => worker.terminate());

// This worker loads its list of depots only when asked, and is ended as soon as it has answered.
document.getElementById('find-depot')!.addEventListener('click', () => {
  const depots = new Worker(new URL('./workers/depot-worker.ts', import.meta.url), { type: 'module' });
  depots.onmessage = (event: MessageEvent<string>) => {
    depots.terminate();
    document.getElementById('depot')!.textContent = event.data;
  };
  depots.postMessage('north');
});
