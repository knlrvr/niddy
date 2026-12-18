// Client-side routing with lazy-loaded pages (dynamic imports become separate chunks).
export function startRouter(view: HTMLElement): void {
  window.addEventListener('hashchange', () => void route(view));
  void route(view);
}

async function route(view: HTMLElement): Promise<void> {
  const target = view.querySelector<HTMLElement>('#route') ?? view;
  if (location.hash === '#/cart') {
    const { renderCart } = await import('./pages/cart');
    renderCart(target);
  } else if (location.hash === '#/about') {
    const { renderAbout } = await import('./pages/about');
    renderAbout(target);
  }
}
