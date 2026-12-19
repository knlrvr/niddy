import { FaqAccordion } from '../../components/faq-accordion';
import { faqs } from '../../lib/content';

export default function FaqPage() {
  return (
    <>
      <h1>Questions</h1>
      <FaqAccordion faqs={faqs} />
    </>
  );
}
