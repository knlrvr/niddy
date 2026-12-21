import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { CLONE_COMMAND } from './site-config';
import { initCopyButtons, initHeader } from './shared/chrome';
import { mountKnitWordmark } from './shared/knit-wordmark';

initHeader();
document.querySelector<HTMLElement>('.hero [data-copy-text]')!.textContent = CLONE_COMMAND;
initCopyButtons();
for (const root of document.querySelectorAll<HTMLElement>('[data-knit-wordmark]')) mountKnitWordmark(root);

// The swatch is the only heavy piece of the page, so it loads as its own chunk.
const swatchRoot = document.getElementById('swatch-root');
if (swatchRoot) {
  void import('./swatch/swatch').then(({ mountSwatch }) => mountSwatch(swatchRoot));
}
