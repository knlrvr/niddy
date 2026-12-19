import { StoreFinder } from '../../components/store-finder';
import { stores } from '../../lib/content';

export default function StoresPage() {
  return (
    <>
      <h1>Our stores</h1>
      <StoreFinder stores={stores} />
    </>
  );
}
