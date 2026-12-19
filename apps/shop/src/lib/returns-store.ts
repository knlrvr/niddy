// Return requests, kept in server memory for as long as the server runs. Stored on globalThis so
// every route handler sees the same map, however the server bundles them.

export type ReturnRequest = { id: string; orderId: string; reason: string; status: string };

const store = ((globalThis as { __tackleReturns?: Map<string, ReturnRequest> }).__tackleReturns ??= new Map());

export function createReturn(orderId: string, reason: string): ReturnRequest {
  const request = { id: `R${1001 + store.size}`, orderId, reason, status: 'Received' };
  store.set(request.id, request);
  return request;
}

export function findReturn(id: string): ReturnRequest | undefined {
  return store.get(id);
}
