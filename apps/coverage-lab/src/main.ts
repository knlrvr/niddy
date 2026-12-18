import { renderHeader } from './components/header';
import { renderHome } from './pages/home';
import { startRouter } from './router';
import { applyPromo } from './lib/promo';

renderHeader(document.getElementById('header')!, 'Tackle Shop');
const view = document.getElementById('view')!;
renderHome(view);
startRouter(view);

document.getElementById('promo')!.addEventListener('click', () => {
  document.getElementById('promo-out')!.textContent = applyPromo('FISH10', 100);
});

document.getElementById('help')!.addEventListener('click', () => {
  window.open('/help.html', 'help', 'popup,width=400,height=300');
});
