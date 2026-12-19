'use client';

import { useState } from 'react';

export function GuideFeedback() {
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [sent, setSent] = useState(false);
  if (sent || answer === 'yes') return <p id="feedback-thanks">Thanks for the feedback!</p>;
  if (answer === 'no')
    return (
      <form
        id="feedback-more"
        onSubmit={(e) => {
          e.preventDefault();
          setSent(true);
        }}
      >
        <label>
          What was missing? <textarea id="feedback-comment" />
        </label>
        <button type="submit">Send</button>
      </form>
    );
  return (
    <p>
      Was this guide helpful?{' '}
      <button type="button" id="feedback-yes" onClick={() => setAnswer('yes')}>
        Yes
      </button>{' '}
      <button type="button" id="feedback-no" onClick={() => setAnswer('no')}>
        No
      </button>
    </p>
  );
}
