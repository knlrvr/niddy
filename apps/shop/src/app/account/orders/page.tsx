import { redirect } from 'next/navigation';
import { ReorderButton } from '../../../components/reorder-button';
import { orders } from '../../../lib/content';
import { formatPrice } from '../../../lib/money';
import { signedInAs } from '../../../lib/session';

export default async function OrdersPage() {
  if (!(await signedInAs())) redirect('/account/login');
  return (
    <>
      <h1>Past orders</h1>
      <ul id="order-list">
        {orders.map((o) => (
          <li key={o.id}>
            {o.id}, placed {o.placed}: {formatPrice(o.items.reduce((sum, i) => sum + i.price * i.qty, 0))}{' '}
            <ReorderButton orderId={o.id} items={o.items} />
          </li>
        ))}
      </ul>
    </>
  );
}
