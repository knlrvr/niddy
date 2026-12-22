'use client';

import styles from './quantity-stepper.module.css';

export function QuantityStepper({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <span className={styles.stepper}>
      <button type="button" id="qty-down" aria-label="One fewer" onClick={() => onChange(Math.max(1, value - 1))}>
        −
      </button>
      <output id="qty">{value}</output>
      <button type="button" id="qty-up" aria-label="One more" onClick={() => onChange(Math.min(9, value + 1))}>
        +
      </button>
    </span>
  );
}
