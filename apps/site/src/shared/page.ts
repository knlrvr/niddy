// What every page starts with: fonts, styles, the header, copy buttons and the knitted wordmark.
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '../styles.css';
import { initCopyButtons, initHeader } from './chrome';
import { mountKnitWordmark } from './knit-wordmark';

export function initPage(): void {
  initHeader();
  initCopyButtons();
  for (const root of document.querySelectorAll<HTMLElement>('[data-knit-wordmark]')) mountKnitWordmark(root);
}
