import { renderHeader } from './components/header';
import { formatPrice } from './lib/price';

renderHeader(document.getElementById('header')!, 'Products');
const products = [
  ['Baitcasting reel', 129.99],
  ['Crankbait, 3-pack', 14.49],
  ['Fluorocarbon line', 22.0],
] as const;
document.getElementById('product-list')!.innerHTML = products
  .map(([name, price]) => `<li>${name}: ${formatPrice(price)}</li>`)
  .join('');
