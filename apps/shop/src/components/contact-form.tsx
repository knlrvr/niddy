'use client';

import { useState } from 'react';
import { validateContact } from '../lib/validate';

export function ContactForm() {
  const [errors, setErrors] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  if (sent) return <p id="contact-sent">Thanks! We answer within two working days.</p>;
  return (
    <form
      id="contact"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const problems = validateContact({
          email: String(data.get('email') ?? ''),
          topic: String(data.get('topic') ?? ''),
          message: String(data.get('message') ?? ''),
        });
        setErrors(problems);
        setSent(problems.length === 0);
      }}
    >
      <label>
        Email <input name="email" id="contact-email" />
      </label>
      <label>
        Topic{' '}
        <select name="topic" id="contact-topic" defaultValue="">
          <option value="">Choose…</option>
          <option value="order">An order</option>
          <option value="gear">Gear advice</option>
        </select>
      </label>
      <label>
        Message <textarea name="message" id="contact-message" />
      </label>
      <button type="submit">Send</button>
      <ul id="contact-errors">
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </form>
  );
}
