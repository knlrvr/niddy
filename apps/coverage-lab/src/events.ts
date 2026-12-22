// The account page, for the event recording suite (tests/events). It plants a secret everywhere
// a recording could pick one up: a cookie, storage, a query string, a request header, the
// console, a page error and a password field. The check fails if any of them reach the file.

// Deliberately fake values, named so the check can look for them.
document.cookie = 'lab_session=cookie-secret-123; path=/';
localStorage.setItem('lab-seen', 'storage-secret-321');
localStorage.setItem('lab-prefs', 'compact');
sessionStorage.setItem('lab-tab', 'session-secret-654');

async function load(): Promise<void> {
  const response = await fetch('/api/session.json?token=query-secret-456', {
    headers: { authorization: 'Bearer header-secret-789', 'x-lab-run': 'events' },
  });
  const { name } = (await response.json()) as { name: string };
  console.log(`signed in as ${name} <jane@example.com>`);
  document.getElementById('greeting')!.textContent = `Hello, ${name}`;
}

document.querySelector('[data-testid="checkout"]')!.addEventListener('click', async () => {
  const response = await fetch('/api/flags.json');
  const flags = (await response.json()) as { checkout: string };
  document.getElementById('flags')!.textContent = `checkout: ${flags.checkout}`;
});

document.getElementById('break')!.addEventListener('click', () => {
  setTimeout(() => {
    throw new Error('payment failed for jane@example.com');
  });
});

void load();
