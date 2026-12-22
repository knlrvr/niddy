import { INSTALL_COMMAND } from './site-config';
import { initPage } from './shared/page';

// The hero's command is filled in before the copy buttons read it.
document.querySelector<HTMLElement>('.hero [data-copy-text]')!.textContent = INSTALL_COMMAND;
initPage();

// The swatch is the only heavy piece of the page, so it loads as its own chunk.
const swatchRoot = document.getElementById('swatch-root');
if (swatchRoot) {
  void import('./swatch/swatch').then(({ mountSwatch }) => mountSwatch(swatchRoot));
}
