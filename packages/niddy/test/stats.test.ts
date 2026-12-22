// Unit tests for the statistics: Fisher's exact test, Benjamini–Hochberg, and the confidence labels.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns } from '../src/flake/align.ts';
import { extractFacts, groupHypotheses } from '../src/flake/facts.ts';
import type { NormalEvent, NormalState } from '../src/flake/normalize.ts';
import type { FlakeRun } from '../src/flake/runs.ts';
import { assess, benjaminiHochberg, fisherOneSided } from '../src/flake/stats.ts';

const O = 'http://shop.test';
const ev = (t: number, kind: NormalEvent['kind'], key: string, extra: Partial<NormalEvent> = {}): NormalEvent => ({ t, kind, page: 0, key, ...extra });
const req = (t: number, path: string) => ev(t, 'request', `request GET ${O}${path}`, { resourceType: 'fetch' });
const res = (t: number, path: string) => ev(t, 'response', `response GET ${O}${path}`, { request: `GET ${O}${path}`, resourceType: 'fetch', status: 200 });

let n = 0;
const run = (outcome: FlakeRun['outcome'], events: NormalEvent[], execution: string): FlakeRun =>
  ({ execution, record: `r${n++}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: Math.max(...events.map((e) => e.t), 0), stress: null, env: {}, policy: 'p', events, state: [] as NormalState[] }) as FlakeRun;

const passingRun = (execution: string) => run('passed', [req(1, '/a'), req(2, '/b'), res(10, '/a'), res(40, '/b')], execution);
const failingRun = (execution: string) => run('failed', [req(1, '/a'), req(2, '/b'), res(10, '/b'), res(40, '/a')], execution);
const many = (k: number, make: () => FlakeRun) => Array.from({ length: k }, make);
const top = (runs: FlakeRun[]) => {
  const alignment = alignRuns(runs);
  return assess(alignment, groupHypotheses(alignment, extractFacts(alignment)))[0];
};

describe('fisherOneSided', () => {
  test('a perfect 10 of 10 against 0 of 10 split is 1 in C(20, 10)', () => {
    assert.ok(Math.abs(fisherOneSided(10, 0, 0, 10) - 1 / 184756) < 1e-12);
  });

  test('matches a known table, and an even split is unremarkable', () => {
    // The tea-tasting table: 3 of 4 right. P(X >= 3) = 17/70.
    assert.ok(Math.abs(fisherOneSided(3, 1, 1, 3) - 17 / 70) < 1e-12);
    assert.ok(fisherOneSided(5, 5, 5, 5) > 0.5);
    assert.equal(fisherOneSided(0, 10, 10, 0), 1);
  });
});

describe('benjaminiHochberg', () => {
  test('adjusts by rank, keeps the order, and never exceeds 1', () => {
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.5]);
    assert.deepEqual(q.map((x) => +x.toFixed(4)), [0.04, 0.0533, 0.0533, 0.5]);
    assert.ok(benjaminiHochberg([0.9, 0.95]).every((x) => x <= 1));
  });

  test('q-values rise with p-values', () => {
    const ps = [0.2, 0.001, 0.03, 0.03, 0.6, 0.0004];
    const q = benjaminiHochberg(ps);
    const byP = ps.map((p, i) => [p, q[i]]).sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < byP.length; i++) assert.ok(byP[i][1] >= byP[i - 1][1]);
    for (let i = 0; i < ps.length; i++) assert.ok(q[i] >= ps[i]);
  });
});

describe('assess', () => {
  test('strong: a clean split, in two repro batches', () => {
    const runs = ['flake-a', 'flake-b'].flatMap((e) => [...many(6, () => passingRun(e)), ...many(6, () => failingRun(e))]);
    const h = top(runs);
    assert.equal(h.confidence, 'strong');
    assert.ok(h.q < 0.05);
    assert.equal(h.executionsHolding, 2);
    assert.deepEqual(h.missing, []);
  });

  test('suggestive: the same split from one execution, not a repro batch', () => {
    const runs = [...many(12, () => passingRun('ci-1')), ...many(12, () => failingRun('ci-1'))];
    const h = top(runs);
    assert.equal(h.confidence, 'suggestive');
    assert.equal(h.reproduced, false);
    assert.equal(h.missing.length, 2);
  });

  test('suggestive: a split that holds in one batch and not the other', () => {
    // In the second batch, failing runs look just like passing ones.
    const lookalike = (e: string) => run('failed', passingRun(e).events, e);
    const runs = [
      ...many(10, () => passingRun('flake-a')), ...many(10, () => failingRun('flake-a')),
      ...many(6, () => passingRun('flake-b')), ...many(2, () => lookalike('flake-b')),
    ];
    const h = top(runs);
    assert.equal(h.executionsHolding, 1);
    assert.equal(h.confidence, 'suggestive');
    assert.match(h.missing.join(), /holding in 2 separate executions \(it holds in 1\)/);
  });

  test('not enough evidence: a big split the correction doesn\'t keep', () => {
    // 6 of 10 failing runs against 1 of 10 passing: an effect of 0.5 and p of about 0.03, but
    // beside a second candidate the corrected q is about 0.06.
    const runs = [
      ...many(6, () => failingRun('flake-a')), ...many(4, () => run('failed', passingRun('x').events, 'flake-b')),
      ...many(1, () => run('passed', failingRun('x').events, 'flake-a')), ...many(9, () => passingRun('flake-b')),
    ];
    const alignment = alignRuns(runs);
    const [found] = groupHypotheses(alignment, extractFacts(alignment));
    const unrelated = { ...found, failing: { with: 5, of: 10 }, passing: { with: 5, of: 10 }, effect: 0 };
    const [h] = assess(alignment, [found, unrelated]);
    assert.ok(h.effect >= 0.5 && h.p < 0.05 && h.q >= 0.05, `effect ${h.effect}, p ${h.p}, q ${h.q}`);
    assert.equal(h.confidence, 'not enough evidence');
  });

  test('not enough evidence: under ten runs on a side, however clean', () => {
    const runs = ['flake-a', 'flake-b'].flatMap((e) => [...many(4, () => passingRun(e)), ...many(4, () => failingRun(e))]);
    const h = top(runs);
    assert.equal(h.effect, 1);
    assert.equal(h.confidence, 'not enough evidence');
    assert.match(h.missing[0], /at least 10 failing and 10 passing runs \(there are 8 and 8\)/);
  });
});
