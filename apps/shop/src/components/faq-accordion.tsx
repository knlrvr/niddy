'use client';

import { useEffect, useState } from 'react';

type Faq = { id: string; question: string; answer: string };

// A link to /faq#returns opens that answer.
export function FaqAccordion({ faqs }: { faqs: Faq[] }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const id = location.hash.slice(1);
    if (faqs.some((f) => f.id === id)) setOpen(id);
  }, [faqs]);
  return (
    <dl id="faq">
      {faqs.map((f) => (
        <div key={f.id}>
          <dt>
            <button type="button" id={`faq-${f.id}`} aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
              {f.question}
            </button>
          </dt>
          {open === f.id && <dd id={`faq-${f.id}-answer`}>{f.answer}</dd>}
        </div>
      ))}
    </dl>
  );
}
