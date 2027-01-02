self.onmessage = async (event: MessageEvent<string>) => {
  const { depotFor } = await import('./depots');
  self.postMessage(depotFor(event.data));
};
