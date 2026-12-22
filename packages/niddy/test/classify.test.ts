// Unit tests for classifying raw misses from a test's history on main, and for the counts that
// keep the raw number beside the labels.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { lineHash, type AuditedTest, type LedgerEntry, type TestOutcome } from '../src/audit.ts';
import { classifyMiss, MIN_HISTORY, missCounts, type ClassificationEntry } from '../src/classify.ts';

const miss = (attempts: string[], id = 'cart'): AuditedTest => ({ id, file: 'tests/cart.spec.ts', titlePath: [id], project: 'chromium', attempts });

/** Ledger lines on main (or a pull request), each giving the test one outcome. */
const history = (outcomes: (TestOutcome | null)[], pullRequest: number | null = null, id = 'cart'): LedgerEntry[] =>
  outcomes.map((o, i) => ({
    schema: 2,
    recordedAt: '2026-12-22T00:00:00.000Z',
    commit: `c${i}`,
    base: 'main',
    mergeBase: `c${i}`,
    mapCommit: null,
    pullRequest,
    run: 'snapshot',
    selection: { runAll: [], tests: [], files: [], total: 1 },
    suite: { tests: 1, passed: 0, failed: 0, flaky: 0, skipped: 0 },
    // null: the test wasn't in that run.
    results: o === null ? { other: 'passed' } : { [id]: o },
    misses: [],
    prev: null,
  }));

const passes = (n: number) => Array<TestOutcome>(n).fill('passed');

describe('classifyMiss', () => {
  test('a test that passed every earlier main run and failed every attempt is a likely regression', () => {
    const c = classifyMiss(miss(['failed', 'failed']), history(passes(MIN_HISTORY)));
    assert.deepEqual(c, { label: 'likely regression', reason: 'it passed all 5 earlier main runs, and failed on every attempt here', evidence: { mainRuns: 5, failingRuns: 0, flakyInRun: false } });
  });

  test('two or more earlier failures on main make it likely flaky', () => {
    const c = classifyMiss(miss(['failed']), history(['passed', 'failed', 'passed', 'flaky', 'passed', 'passed']));
    assert.equal(c.label, 'likely flaky');
    assert.equal(c.reason, 'it failed in 2 of 6 earlier main runs');
  });

  test('a pass on retry in the same run is likely flaky, unless main says the test is steady', () => {
    assert.deepEqual(classifyMiss(miss(['failed', 'passed']), []), {
      label: 'likely flaky',
      reason: 'it failed, then passed on retry in the same run',
      evidence: { mainRuns: 0, failingRuns: 0, flakyInRun: true },
    });
    assert.equal(classifyMiss(miss(['failed', 'passed']), history(['passed', 'failed', ...passes(4)])).reason, 'it failed, then passed on retry in the same run, and failed in 1 of 6 earlier main runs');
    const steady = classifyMiss(miss(['failed', 'passed']), history(passes(6)));
    assert.deepEqual([steady.label, steady.reason], ['unclear', 'it passed on retry, but it passed all 6 earlier main runs']);
  });

  test('too little history, one earlier failure, or a test already failing on main is unclear', () => {
    assert.equal(classifyMiss(miss(['failed']), history(passes(MIN_HISTORY - 1))).reason, 'main has only 4 earlier main runs of this test, fewer than 5');
    assert.equal(classifyMiss(miss(['failed']), history(['failed', ...passes(5)])).reason, 'it failed in only 1 of 6 earlier main runs');
    const broken = classifyMiss(miss(['failed']), history(['failed', 'failed', 'flaky', 'failed', 'failed']));
    assert.deepEqual([broken.label, broken.reason], ['unclear', 'it failed in all 5 earlier main runs, so it was already failing on main']);
  });

  test('only main runs where the test ran count: pull requests, skips and runs without it are left out', () => {
    const earlier = [...history(passes(4)), ...history(passes(3), 12), ...history(['skipped', null])];
    const c = classifyMiss(miss(['failed']), earlier);
    assert.equal(c.label, 'unclear');
    assert.equal(c.evidence.mainRuns, 4);
    // Ledger lines from before results were kept say nothing either.
    const old = history(passes(MIN_HISTORY)).map(({ results: _, ...e }) => ({ ...e, schema: 1 }));
    assert.equal(classifyMiss(miss(['failed']), old).evidence.mainRuns, 0);
  });
});

describe('missCounts', () => {
  test('counts every raw miss, and each by its latest label, with unlabelled ones as unclear', () => {
    const entries = history(['failed', 'failed']);
    entries[0].misses = [miss(['failed'], 'a'), miss(['failed'], 'b')];
    entries[1].misses = [miss(['failed'], 'a')];
    const lines = entries.map((e) => JSON.stringify(e));
    const label = (line: number, test: string, l: ClassificationEntry['label']) =>
      ({ ledgerLine: lineHash(lines[line]), test, label: l }) as ClassificationEntry;
    const counts = missCounts(lines, entries, [label(0, 'a', 'unclear'), label(0, 'a', 'likely flaky'), label(1, 'a', 'likely regression')], lineHash);
    assert.deepEqual(counts, { audits: 2, raw: 3, 'likely flaky': 1, 'likely regression': 1, unclear: 1 });
  });
});

describe('flake repro history', () => {
  test('a test repro saw pass and fail is likely flaky, even with a clean main history', () => {
    const c = classifyMiss(miss(['failed']), history(passes(MIN_HISTORY)), { passed: 12, failed: 10 });
    assert.equal(c.label, 'likely flaky');
    assert.equal(c.reason, 'niddy flake repro saw it fail in 10 of 22 runs and pass in the rest');
    assert.deepEqual(c.evidence.repro, { passed: 12, failed: 10 });
  });

  test('repro runs that only passed, or only failed, change nothing; always failing on main still wins', () => {
    assert.equal(classifyMiss(miss(['failed']), history(passes(MIN_HISTORY)), { passed: 20, failed: 0 }).label, 'likely regression');
    assert.equal(classifyMiss(miss(['failed']), history(Array<TestOutcome>(MIN_HISTORY).fill('failed')), { passed: 3, failed: 3 }).label, 'unclear');
  });

  test('knownFlaky: repro alone makes a test known flaky, with its counts', async () => {
    const { knownFlaky } = await import('../src/classify.ts');
    assert.equal(knownFlaky(history(passes(3)), 'cart', { passed: 5, failed: 0 }), null);
    assert.deepEqual(knownFlaky(history(passes(3)), 'cart', { passed: 5, failed: 2 }), { mainRuns: 3, failingRuns: 0, repro: { passed: 5, failed: 2 } });
  });
});
