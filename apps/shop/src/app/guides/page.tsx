import { GuideFilter } from '../../components/guide-filter';
import { guides } from '../../lib/content';

export default function GuidesPage() {
  return (
    <>
      <h1>Guides</h1>
      <GuideFilter guides={guides.map(({ slug, title, topic }) => ({ slug, title, topic }))} />
    </>
  );
}
