import Link from 'next/link';
import { DealCountdown } from '../../components/deal-countdown';
import { products } from '../../lib/catalog';
import { formatPrice } from '../../lib/money';

const DEALS_END = '2027-01-01T05:00:00Z';

export default function DealsPage() {
  const deals = products.filter((p) => p.deal !== undefined);
  return (
    <>
      <h1>Winter deals</h1>
      <DealCountdown endsAt={DEALS_END} />
      <ul id="deal-list">
        {deals.map((p) => (
          <li key={p.id}>
            <Link href={`/p/${p.id}`}>{p.name}</Link> {formatPrice(p.deal!)} <s>{formatPrice(p.price)}</s>
          </li>
        ))}
      </ul>
    </>
  );
}
