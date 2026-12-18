// The swatch's pretend suite: 8 spec files, 12 tests each. Each changed file maps to the tests that
// ran it, the way niddy's coverage map will, plus the safety rules that override the map.

export const SPECS = [
  'smoke.spec.ts',
  'home.spec.ts',
  'search.spec.ts',
  'cart.spec.ts',
  'cart-edit.spec.ts',
  'checkout.spec.ts',
  'account.spec.ts',
  'admin.spec.ts',
] as const;

export const COLUMNS = 12;
export const TOTAL = SPECS.length * COLUMNS;

/** Tests that always run, whatever changed: the first four smoke tests. */
export const ALWAYS_RUN = new Set([0, 1, 2, 3]);

const row = (r: number, from = 0, to = COLUMNS - 1) =>
  Array.from({ length: to - from + 1 }, (_, i) => r * COLUMNS + from + i);

export type Change = {
  file: string;
  /** Test indexes that ran the file, before safety rules. */
  touchedBy: number[];
  /** A safety rule that overrides the map, if any. */
  rule?: 'everything';
  explanation: string;
};

export const CHANGES: Change[] = [
  {
    file: 'src/cart/total.ts',
    touchedBy: [...row(3), ...row(5, 0, 1)],
    explanation: 'Every cart test ran this file, and so did the two checkout tests that show the total.',
  },
  {
    file: 'src/checkout/tax.ts',
    touchedBy: row(5, 0, 8),
    explanation: 'Only checkout tests that reach the tax step ran it.',
  },
  {
    file: 'src/components/Header.tsx',
    touchedBy: [0, 1, 2, 3, 4, 5, 6].flatMap((r) => row(r)),
    explanation: 'Almost every page renders the header. Admin pages have their own layout, so they stay skipped.',
  },
  {
    file: 'package-lock.json',
    touchedBy: [],
    rule: 'everything',
    explanation: 'Dependencies changed, and coverage can’t see what that affects. Everything runs.',
  },
  {
    file: 'README.md',
    touchedBy: [],
    explanation: 'Docs can’t change how the app behaves. Only the smoke tests run.',
  },
];

export function selectionFor(change: Change): Set<number> {
  if (change.rule === 'everything') return new Set(Array.from({ length: TOTAL }, (_, i) => i));
  return new Set([...ALWAYS_RUN, ...change.touchedBy]);
}
