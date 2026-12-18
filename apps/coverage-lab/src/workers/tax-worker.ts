function computeTax(subtotal: number): number {
  return Math.round(subtotal * 0.0475 * 100) / 100;
}

self.onmessage = (event: MessageEvent<number>) => {
  self.postMessage(computeTax(event.data));
};
