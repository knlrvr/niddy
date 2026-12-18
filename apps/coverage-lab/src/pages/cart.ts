import { cartTotal, formatPrice } from '../lib/price';

export function renderCart(el: HTMLElement): void {
  const items = [24.99, 8.5, 3.25];
  el.innerHTML = `<p id="cart-total">Cart total: ${formatPrice(cartTotal(items))}</p>`;
}
