export function renderHeader(el: HTMLElement, title: string): void {
  el.innerHTML = `
    <h1>${title}</h1>
    <nav>
      <a href="/index.html" id="nav-home">Home</a>
      <a href="/products.html" id="nav-products">Products</a>
      <a href="/checkout.html" id="nav-checkout">Checkout</a>
    </nav>`;
}
