import { taxRates } from './tax-rates';

const state = new URLSearchParams(self.location.search).get('state') ?? 'NC';

function computeTax(subtotal: number): number {
  return Math.round(subtotal * taxRates[state] * 100) / 100;
}

self.onmessage = (event: MessageEvent<number>) => {
  self.postMessage(computeTax(event.data));
};
