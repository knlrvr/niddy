import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { initCopyButtons, initHeader } from './shared/chrome';
import { mountKnitWordmark } from './shared/knit-wordmark';

initHeader();
initCopyButtons();
for (const root of document.querySelectorAll<HTMLElement>('[data-knit-wordmark]')) mountKnitWordmark(root);
