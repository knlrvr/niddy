// Unit tests for alignment: Needleman–Wunsch, windows, and the ids events share across runs.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns, needlemanWunsch, splitWindows } from '../src/flake/align.ts';
import type { NormalEvent } from '../src/flake/normalize.ts';
import type { FlakeRun } from '../src/flake/runs.ts';

describe('needlemanWunsch', () => {
  test('matches the common items in order and leaves the rest on their own', () => {
    assert.deepEqual(needlemanWunsch(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd']), [
      [0, 0],
      [1, null],
      [2, 1],
      [null, 2],
      [3, 3],
    ]);
  });

  test('handles empty sides', () => {
    assert.deepEqual(needlemanWunsch([], ['a']), [[null, 0]]);
    assert.deepEqual(needlemanWunsch(['a'], []), [[0, null]]);
  });

  test('never pairs unequal items', () => {
    const pairs = needlemanWunsch(['a', 'b'], ['c', 'd']);
    assert.ok(pairs.every(([x, y]) => x === null || y === null));
    assert.equal(pairs.length, 4);
  });
});

const ev = (t: number, kind: NormalEvent['kind'], key: string): NormalEvent => ({ t, kind, page: 0, key });

describe('splitWindows', () => {
  test('opens a window at each action and step start, not at a step end', () => {
    const windows = splitWindows([
      ev(1, 'navigation', 'navigate /'),
      ev(5, 'step', 'step "pay"'),
      ev(6, 'action', 'click button "Pay"'),
      ev(7, 'request', 'request POST /api/pay'),
      ev(9, 'step', 'end of step "pay"'),
      ev(10, 'console', 'console.log paid'),
    ]);
    assert.deepEqual(
      windows.map((w) => [w.opener, w.events.map((e) => e.key)]),
      [
        ['start', ['navigate /']],
        ['step "pay"', ['step "pay"']],
        ['click button "Pay"', ['click button "Pay"', 'request POST /api/pay', 'end of step "pay"', 'console.log paid']],
      ],
    );
  });
});

const run = (outcome: FlakeRun['outcome'], events: NormalEvent[]): FlakeRun =>
  ({ execution: 'e1', record: `${outcome}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: 0, stress: null, env: {}, policy: 'p', events, state: [] }) as FlakeRun;

describe('alignRuns', () => {
  const passing = () =>
    run('passed', [
      ev(1, 'navigation', 'navigate /reserve'),
      ev(2, 'request', 'request GET /api/member'),
      ev(4, 'console', 'console.log ready'),
      ev(5, 'response', 'response GET /api/member'),
      ev(10, 'action', 'click button "Reserve"'),
      ev(11, 'request', 'request GET /api/cart'),
      ev(12, 'request', 'request GET /api/cart'),
      ev(13, 'console', 'console.log reserved'),
    ]);

  test('the same event gets the same id in every run, whatever its timing', () => {
    const failing = run('failed', [
      ev(1, 'navigation', 'navigate /reserve'),
      ev(2, 'request', 'request GET /api/member'),
      ev(3, 'console', 'console.warn slow network'),
      ev(4, 'console', 'console.log ready'),
      ev(6, 'action', 'click button "Reserve"'),
      ev(30, 'response', 'response GET /api/member'),
      ev(31, 'request', 'request GET /api/cart'),
    ]);
    const { reference, runs } = alignRuns([passing(), passing(), failing]);
    assert.deepEqual(
      reference.map((w) => w.label),
      ['w0 start', 'w1 click button "Reserve"'],
    );
    const ids = (i: number) => runs[i].aligned.map((e) => e.id);
    assert.deepEqual(ids(2), [
      'w0 start › navigate /reserve #1',
      'w0 start › request GET /api/member #1',
      'w0 start › console.warn slow network #extra1',
      'w0 start › console.log ready #1',
      'w1 click button "Reserve" › click button "Reserve" #1',
      // The late response is in the click's window: it came after the click.
      'w1 click button "Reserve" › response GET /api/member #1',
      'w1 click button "Reserve" › request GET /api/cart #1',
    ]);
    assert.ok(ids(0).includes('w1 click button "Reserve" › request GET /api/cart #2'));
    assert.ok(ids(0).includes('w0 start › response GET /api/member #1'));
  });

  test('a run that stopped early still lines up its windows, and an extra action has a window of its own', () => {
    const early = run('failed', [ev(1, 'navigation', 'navigate /reserve')]);
    const extra = run('failed', [
      ev(1, 'navigation', 'navigate /reserve'),
      ev(8, 'action', 'click button "Close"'),
      ev(10, 'action', 'click button "Reserve"'),
    ]);
    const { runs } = alignRuns([passing(), passing(), early, extra]);
    assert.deepEqual(runs[2].windowMap, [0]);
    assert.deepEqual(runs[3].windowMap, [0, null, 1]);
    assert.equal(runs[3].aligned[1].id, 'extra click button "Close" › click button "Close" #extra1');
    assert.equal(runs[3].aligned[2].window, 1);
  });

  test('no runs, no reference', () => {
    assert.deepEqual(alignRuns([]), { reference: [], runs: [] });
  });
});
