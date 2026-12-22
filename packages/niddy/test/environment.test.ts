// Unit tests for environment comparison: values failures cluster on lead, and noise doesn't.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns } from '../src/flake/align.ts';
import { compareEnvironments, environmentFacts } from '../src/flake/environment.ts';
import { extractFacts, groupHypotheses } from '../src/flake/facts.ts';
import type { NormalEvent, NormalState } from '../src/flake/normalize.ts';
import type { FlakeRun } from '../src/flake/runs.ts';
import { assess } from '../src/flake/stats.ts';
import { describeEnvironment } from '../src/environment.ts';

const O = 'http://shop.test';
const ev = (t: number, kind: NormalEvent['kind'], key: string, extra: Partial<NormalEvent> = {}): NormalEvent => ({ t, kind, page: 0, key, ...extra });
const events = [ev(1, 'request', `request GET ${O}/a`, { resourceType: 'fetch' }), ev(10, 'response', `response GET ${O}/a`, { request: `GET ${O}/a`, resourceType: 'fetch', status: 200 })];

let n = 0;
const run = (outcome: FlakeRun['outcome'], env: Record<string, unknown>, more: Partial<FlakeRun> = {}): FlakeRun =>
  ({ execution: n % 2 ? 'flake-a' : 'flake-b', record: `r${n++}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: n % 2, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: 10, stress: null, env, policy: 'p', events, state: [] as NormalState[], ...more }) as FlakeRun;

const zones = (zone: string, k: number, outcome: FlakeRun['outcome']) => Array.from({ length: k }, () => run(outcome, { browserTimeZone: zone, node: 'v22' }));

describe('environment', () => {
  test('failures in two time zones: one fact naming both, and it leads', () => {
    const runs = [...zones('America/New_York', 6, 'failed'), ...zones('America/Los_Angeles', 5, 'failed'), ...zones('UTC', 6, 'passed'), ...zones('Asia/Tokyo', 6, 'passed')];
    const alignment = alignRuns(runs);
    const facts = environmentFacts(alignment);
    const zone = facts.filter((f) => f.id.startsWith('environment browserTimeZone='));
    assert.deepEqual(zone.map((f) => f.text), ['browser time zone is America/Los_Angeles or America/New_York']);
    const [top] = assess(alignment, groupHypotheses(alignment, [...facts, ...extractFacts(alignment)]));
    assert.equal(top.lead.text, zone[0].text);
    assert.deepEqual([top.failing, top.passing], [{ with: 11, of: 11 }, { with: 0, of: 12 }]);
    assert.equal(top.confidence, 'strong');
  });

  test('only keys that vary are compared; worker slot and shard come from the attempt', () => {
    const runs = [run('failed', { node: 'v22', os: 'linux' }, { shard: { index: 1, total: 2 } }), run('passed', { node: 'v22', os: 'darwin' }, { shard: { index: 2, total: 2 } })];
    const keys = compareEnvironments(runs).map((c) => c.key);
    assert.deepEqual(keys, ['os', 'workerSlot', 'shard']);
  });

  test('a value seen in under 3 runs, or a key with a value per run, makes no fact', () => {
    const rare = [...zones('UTC', 12, 'passed'), ...zones('UTC', 8, 'failed'), ...zones('Asia/Tokyo', 2, 'failed')];
    assert.deepEqual(environmentFacts(alignRuns(rare)), []);
    const unique = Array.from({ length: 20 }, (_, i) => run(i < 10 ? 'failed' : 'passed', { build: `b${i}` }));
    assert.deepEqual(environmentFacts(alignRuns(unique)).map((f) => f.text), []);
  });

  test('an even spread is no environment hypothesis worth leading', () => {
    const runs = [...zones('UTC', 6, 'failed'), ...zones('UTC', 6, 'passed'), ...zones('Asia/Tokyo', 6, 'failed'), ...zones('Asia/Tokyo', 5, 'passed')];
    const alignment = alignRuns(runs);
    const env = assess(alignment, groupHypotheses(alignment, environmentFacts(alignment)));
    assert.ok(env.every((h) => h.effect < 0.5 && h.confidence === 'not enough evidence'));
  });
});

describe('describeEnvironment', () => {
  test('names the CI provider and runner, and the build, but no other variable', () => {
    const env = describeEnvironment(4, { GITHUB_ACTIONS: 'true', RUNNER_OS: 'Linux', ImageOS: 'ubuntu24', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_SHA: 'abc123', SECRET_TOKEN: 'do-not-keep', HOME: '/home/someone' });
    assert.equal(env.ci, 'github-actions');
    assert.equal(env.runner, 'Linux ubuntu24 github-hosted');
    assert.equal(env.build, 'abc123');
    assert.equal(env.workers, 4);
    assert.doesNotMatch(JSON.stringify(env), /do-not-keep|someone/);
  });

  test('outside CI there is no provider; NIDDY_BUILD wins over the CI commit', () => {
    assert.equal(describeEnvironment(null, {}).ci, null);
    assert.equal(describeEnvironment(null, { CI: 'false' }).ci, null);
    assert.equal(describeEnvironment(null, { CI: '1' }).ci, 'ci');
    assert.equal(describeEnvironment(null, { NIDDY_BUILD: 'mine', GITHUB_SHA: 'theirs' }).build, 'mine');
  });
});
