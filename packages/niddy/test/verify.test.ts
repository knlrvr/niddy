// Unit tests for flake verify: which intervention an explanation suggests, and the verdict.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns } from '../src/flake/align.ts';
import { extractFacts, groupHypotheses } from '../src/flake/facts.ts';
import type { NormalEvent, NormalState } from '../src/flake/normalize.ts';
import type { FlakeRun } from '../src/flake/runs.ts';
import { parseTarget, pathPattern, suggestIntervention, verdict } from '../src/flake/verify.ts';
import { checkIntervention, interventionFromEnv } from '../src/intervene.ts';

const O = 'http://shop.test';
const ev = (t: number, kind: NormalEvent['kind'], key: string, extra: Partial<NormalEvent> = {}): NormalEvent => ({ t, kind, page: 0, key, ...extra });
const req = (t: number, path: string) => ev(t, 'request', `request GET ${O}${path}`, { resourceType: 'fetch' });
const res = (t: number, path: string, durationMs?: number) => ev(t, 'response', `response GET ${O}${path}`, { request: `GET ${O}${path}`, resourceType: 'fetch', status: 200, ...(durationMs ? { durationMs } : {}) });
const click = (t: number) => ev(t, 'action', 'click button "Reserve"', { target: 'button "Reserve"' });

let n = 0;
const run = (outcome: FlakeRun['outcome'], events: NormalEvent[]): FlakeRun =>
  ({ execution: 'flake-a', record: `r${n++}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: 100, stress: null, env: {}, policy: 'p', events, state: [] as NormalState[] }) as FlakeRun;
const lead = (runs: FlakeRun[]) => {
  const alignment = alignRuns(runs);
  return groupHypotheses(alignment, extractFacts(alignment))[0].lead;
};

describe('suggestIntervention', () => {
  test('a click before a response: delay the response', () => {
    const runs = [
      ...Array.from({ length: 5 }, () => run('passed', [req(1, '/api/member/:id'), res(20, '/api/member/:id'), click(50)])),
      ...Array.from({ length: 5 }, () => run('failed', [req(1, '/api/member/:id'), click(15), res(60, '/api/member/:id')])),
    ];
    const suggested = suggestIntervention(lead(runs), 400)!;
    assert.equal(suggested.target, 'GET /api/member/:id');
    assert.deepEqual(suggested.delay, { method: 'GET', path: '^/api/member/[^/]+$', ms: 400 });
    assert.ok(new RegExp(suggested.delay.path).test('/api/member/7'));
  });

  test('a slow response: delay it; a fact niddy can\'t act on: nothing', () => {
    const passing = Array.from({ length: 6 }, (_, i) => run('passed', [req(1, '/api/stock?sku=1'), res(300 + i, '/api/stock?sku=1', 300 + i)]));
    const failing = Array.from({ length: 4 }, () => run('failed', [req(1, '/api/stock?sku=1'), res(1400, '/api/stock?sku=1', 1400)]));
    const slow = lead([...passing, ...failing]);
    assert.equal(slow.kind, 'timing');
    assert.equal(suggestIntervention(slow)!.delay.path, '^/api/stock$');
    assert.equal(suggestIntervention({ kind: 'environment', about: [] }), null);
    assert.equal(suggestIntervention({ kind: 'order', about: ['click button "Go"', 'navigate http://shop.test/'] }), null);
  });
});

describe('targets', () => {
  test('a --delay target becomes a method and an anchored path pattern', () => {
    assert.deepEqual(parseTarget('GET /api/session.json'), { method: 'GET', path: '^/api/session\\.json$' });
    assert.deepEqual(parseTarget('/api/items/:id'), { method: null, path: '^/api/items/[^/]+$' });
    assert.equal(pathPattern('http://shop.test/'), '^/$');
    assert.throws(() => parseTarget('GET two words'));
  });

  test('NIDDY_INTERVENE is checked; a zero delay is the control\'s sham', () => {
    assert.deepEqual(interventionFromEnv({ NIDDY_INTERVENE: '{"delay":{"path":"^/a$","ms":0}}' }), { delay: { method: null, path: '^/a$', ms: 0 } });
    assert.equal(interventionFromEnv({}), null);
    assert.throws(() => checkIntervention({ delay: { path: '^/a$', ms: -1 } }));
    assert.throws(() => checkIntervention({ delay: { path: '(', ms: 10 } }));
    assert.equal(checkIntervention({ delay: { path: 'x', ms: 5, method: 'get' } }).delay.method, 'GET');
  });
});

describe('verdict', () => {
  test('supported only when significantly and substantially more failures', () => {
    assert.equal(verdict({ passed: 16, failed: 14 }, { passed: 0, failed: 30 }).supported, true);
    assert.equal(verdict({ passed: 15, failed: 15 }, { passed: 14, failed: 16 }).supported, false);
    const ceiling = verdict({ passed: 4, failed: 26 }, { passed: 0, failed: 30 });
    assert.equal(ceiling.supported, false);
    assert.equal(ceiling.nearCeiling, true);
    // Fewer failures with the intervention is never support.
    assert.equal(verdict({ passed: 0, failed: 30 }, { passed: 30, failed: 0 }).supported, false);
  });
});
