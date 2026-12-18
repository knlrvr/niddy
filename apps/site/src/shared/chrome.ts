// Behavior shared by every page: the mobile menu, repo links and copy buttons.
import { REPO_URL } from '../site-config';

export function initHeader(): void {
  const button = document.querySelector<HTMLButtonElement>('.menu-button');
  const nav = document.getElementById('site-nav');
  if (button && nav) {
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? 'Close' : 'Menu';
      nav.classList.toggle('is-open', open);
    });
    nav.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('a') && nav.classList.contains('is-open')) button.click();
    });
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-repo-link]')) link.href = REPO_URL;
}

export function initCopyButtons(): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-copy-root]')) {
    const button = root.querySelector<HTMLButtonElement>('[data-copy-button]');
    const source = root.querySelector<HTMLElement>('[data-copy-text]');
    if (!button || !source) continue;
    button.addEventListener('click', async () => {
      const text = source.textContent ?? '';
      try {
        await navigator.clipboard.writeText(text);
        flash(button, 'Copied');
      } catch {
        flash(button, 'Press Ctrl+C');
        selectText(source);
      }
    });
  }
}

function flash(button: HTMLButtonElement, label: string): void {
  const original = button.dataset.label ?? button.textContent ?? 'Copy';
  button.dataset.label = original;
  button.textContent = label;
  window.setTimeout(() => (button.textContent = original), 2000);
}

function selectText(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
