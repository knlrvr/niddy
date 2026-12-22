// The storefront's API client: every call the browser makes to /api, in one place.

type Reply<T> = ({ ok: true } & T) | { ok: false; error: string };

async function call<T>(url: string, init?: RequestInit): Promise<Reply<T>> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  return response.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? 'Something went wrong.' };
}

export function checkGiftCard(code: string) {
  return call<{ balance: number }>(`/api/gift-card?code=${encodeURIComponent(code)}`);
}

export function requestReturn(orderId: string, reason: string) {
  return call<{ id: string }>('/api/returns', { method: 'POST', body: JSON.stringify({ orderId, reason }) });
}

export function returnStatus(id: string) {
  return call<{ status: string; orderId: string }>(`/api/returns/${encodeURIComponent(id)}`);
}

export function signIn(email: string, password: string) {
  return call<object>('/api/login', { method: 'POST', body: JSON.stringify({ email, password }) });
}

export async function signOut() {
  await fetch('/api/logout', { method: 'POST' });
}
