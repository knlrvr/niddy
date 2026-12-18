export function renderHome(view: HTMLElement): void {
  view.innerHTML = `
    <p id="welcome">Welcome to the tackle shop</p>
    <a href="#/cart" id="link-cart">Cart</a>
    <a href="#/about" id="link-about">About</a>
    <div id="route"></div>`;
}
