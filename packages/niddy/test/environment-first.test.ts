import { test } from 'node:test';
import assert from 'node:assert/strict';
import { environmentFirst } from '../src/flake/explain.ts';
import type { Assessed } from '../src/flake/stats.ts';

// Hypotheses as assess() leaves them, ranked by score: only what the ordering reads.
const h = (id: string, kind: string, effect: number, q = 0.001, confidence: Assessed['confidence'] = 'strong') =>
  ({ lead: { id, kind, text: id }, effect, q, confidence }) as unknown as Assessed;
const order = (ranked: Assessed[]) => {
  const { hypotheses, environmentLeads } = environmentFirst(ranked);
  return { ids: hypotheses.map((x) => x.lead.id), environmentLeads };
};

test('an environment that separates the runs as well as any app fact leads, as a time zone does', () => {
  const ranked = [h('dispatch day text', 'value', 1), h('time zone is New York', 'environment', 1), h('slower page', 'timing', 0.6)];
  assert.deepEqual(order(ranked), { ids: ['time zone is New York', 'dispatch day text', 'slower page'], environmentLeads: true });
});

test('an environment that only partly matches the failures stays below an app fact that matches them better', () => {
  // The CI run: worker slot 1 in 10 of 12 failing and 8 of 28 passing runs, the planted click in all failing runs and none passing.
  const ranked = [h('click landed on the backdrop', 'value', 1), h('worker slot is 1', 'environment', 0.55)];
  assert.deepEqual(order(ranked), { ids: ['click landed on the backdrop', 'worker slot is 1'], environmentLeads: false });
});

test('only app hypotheses that hold up can keep an environment from leading', () => {
  const notSignificant = h('rare console message', 'presence', 0.9, 0.2, 'not enough evidence');
  const tooSmall = h('slightly slower', 'timing', 0.4, 0.01, 'not enough evidence');
  const ranked = [notSignificant, tooSmall, h('runner is ubuntu-22', 'environment', 0.7, 0.01, 'suggestive')];
  assert.deepEqual(order(ranked).ids, ['runner is ubuntu-22', 'rare console message', 'slightly slower']);
});

test("an environment that doesn't hold up never leads, and the rest keep their rank", () => {
  const ranked = [h('race', 'order', 0.6, 0.04, 'suggestive'), h('worker slot is 0', 'environment', 0.8, 0.09, 'not enough evidence'), h('late', 'timing', 0.5)];
  assert.deepEqual(order(ranked), { ids: ['race', 'worker slot is 0', 'late'], environmentLeads: false });
  assert.deepEqual(order([]), { ids: [], environmentLeads: false });
});
