import { WishlistView } from '../../components/wishlist-view';
import { products } from '../../lib/catalog';

export default function WishlistPage() {
  return (
    <>
      <h1>Wishlist</h1>
      <WishlistView products={products.map((p) => ({ id: p.id, name: p.name, price: p.deal ?? p.price }))} />
    </>
  );
}
