// Unit tests for test time avoided, the wall-clock estimate and its threshold, and durations.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runTime, type LedgerEntry } from '../src/audit.ts';
import type { CoverageMap, RunRecord } from '../src/coverage-map.ts';
import type { Selection } from '../src/select.ts';
import { formatDuration, MIN_TIMED_RUNS, timeAvoidedFromMap, timeSavedLines, wallClockRatio } from '../src/time-saved.ts';

const selection = (ids: string[], files: string[] = [], runAll: Selection['runAll'] = []): Selection => ({
  runAll,
  tests: ids.map((id) => ({ id, file: `tests/${id}.spec.ts`, titlePath: [id], project: '', reasons: [] })),
  files: files.map((file) => ({ file, reasons: [] })),
  ignored: [],
  total: 3,
});

describe('timeAvoidedFromMap', () => {
  const map = {
    tests: {
      a: { file: 'tests/a.spec.ts', durationMs: 1000 },
      b: { file: 'tests/b.spec.ts', durationMs: 2000 },
      c: { file: 'tests/c.spec.ts', durationMs: 4000 },
    },
  } as unknown as CoverageMap;

  test('sums the durations of the tests the selection skips', () => {
    assert.deepEqual(timeAvoidedFromMap(map, selection(['a'])), { avoidedMs: 6000, totalMs: 7000 });
    // A whole file runs all its tests.
    assert.deepEqual(timeAvoidedFromMap(map, selection(['a'], ['tests/c.spec.ts'])), { avoidedMs: 2000, totalMs: 7000 });
  });

  test('running everything avoids nothing', () => {
    assert.deepEqual(timeAvoidedFromMap(map, selection([], [], [{ rule: 'config', reason: '' }])), { avoidedMs: 0, totalMs: 7000 });
  });
});

describe('runTime', () => {
  const record = (id: string, retry: number, startedAt: number | undefined, durationMs: number) =>
    ({ test: { id, file: `tests/${id}.spec.ts`, titlePath: [id], project: '' }, attempt: { retry, status: 'passed', durationMs, startedAt } }) as RunRecord;

  test('measures test time over every attempt, wall-clock from first start to last end, and what was skipped', () => {
    // Two workers: a and its retry on one, b alongside, c after.
    const records = [record('a', 0, 1000, 500), record('a', 1, 1500, 500), record('b', 0, 1000, 1200), record('c', 0, 2200, 300)];
    assert.deepEqual(runTime(records, selection(['b'])), { testMs: 2500, wallMs: 1500, avoidedMs: 1300 });
    assert.equal(runTime(records, selection([], [], [{ rule: 'config', reason: '' }])).avoidedMs, 0);
  });

  test('records from before start times were kept leave wall-clock unknown', () => {
    assert.equal(runTime([record('a', 0, 1000, 500), record('b', 0, undefined, 500)], selection([])).wallMs, null);
    assert.equal(runTime([], selection([])).wallMs, null);
  });
});

describe('wallClockRatio', () => {
  const timed = (testMs: number, wallMs: number | null) => ({ time: { testMs, wallMs, avoidedMs: 0 } }) as LedgerEntry;

  test(`needs ${MIN_TIMED_RUNS} timed full runs, then gives the median ratio of wall-clock to test time`, () => {
    const runs = Array.from({ length: MIN_TIMED_RUNS - 1 }, (_, i) => timed(1000, 250 + i));
    assert.deepEqual(wallClockRatio(runs), { runs: MIN_TIMED_RUNS - 1, ratio: null });
    // Untimed runs and older lines don't count toward the threshold.
    assert.equal(wallClockRatio([...runs, timed(1000, null), timed(0, 0), {} as LedgerEntry]).ratio, null);
    // Ten runs: 0.25 to 0.258 and one slow outlier; the median ignores the outlier.
    assert.deepEqual(wallClockRatio([...runs, timed(1000, 900)]), { runs: 10, ratio: 0.2545 });
    assert.equal(wallClockRatio([...runs, timed(1000, 900), timed(1000, 260)]).ratio, 0.255);
  });
});

describe('time saved, for people', () => {
  test('formats durations', () => {
    assert.deepEqual([850, 4200, 59_999, 1_872_000, 7_500_000].map(formatDuration), ['850 ms', '4.2 s', '1 min 0 s', '31 min 12 s', '2 h 5 min']);
  });

  test('says when the wall-clock estimate is held back, and gives it once there is history', () => {
    assert.deepEqual(timeSavedLines('Test time avoided:', 120_000, 600_000, { runs: 3, ratio: null }), [
      'Test time avoided: 2 min 0 s of 10 min 0 s of test time.',
      "Wall-clock time isn't estimated until the ledger has 10 timed full runs; it has 3.",
    ]);
    assert.equal(
      timeSavedLines('Test time avoided:', 120_000, 600_000, { runs: 12, ratio: 0.25 })[1],
      "That's about 30.0 s of wall-clock time, from the median ratio of wall-clock to test time (0.25) in 12 full runs.",
    );
  });
});
