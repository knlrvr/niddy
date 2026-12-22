// Unit tests for shadow and selective mode, and the deterministic audit sample of pull requests.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runPlan, sampledForAudit } from '../src/sampling.ts';

const numbers = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('sampledForAudit', () => {
  test('picks the same pull requests every time: these, of the first 100, at 10%', () => {
    // A change to the hash would change which pull requests get audited, so it's pinned here.
    assert.deepEqual(numbers(100).filter((n) => sampledForAudit(n, 0.1)), [2, 7, 13, 15, 23, 44, 53, 68, 84, 89, 98]);
  });

  test('samples close to the share across many pull requests', () => {
    for (const share of [0.05, 0.1, 0.5]) {
      const rate = numbers(100_000).filter((n) => sampledForAudit(n, share)).length / 100_000;
      assert.ok(Math.abs(rate - share) < 0.005, `${rate} should be near ${share}`);
    }
  });

  test('a larger share keeps every pull request a smaller one sampled', () => {
    const small = numbers(1000).filter((n) => sampledForAudit(n, 0.1));
    assert.ok(small.every((n) => sampledForAudit(n, 0.3)));
  });

  test('a share of 0 samples none and 1 samples all', () => {
    assert.ok(numbers(1000).every((n) => !sampledForAudit(n, 0) && sampledForAudit(n, 1)));
  });
});

describe('runPlan', () => {
  test('shadow mode runs everything and audits it, on a pull request or not', () => {
    for (const pr of [null, 1, 2]) assert.deepEqual([runPlan('shadow', pr, 0.1).runs, runPlan('shadow', pr, 0.1).audited], ['everything', true]);
  });

  test('selective mode runs the selection, or everything on a sampled pull request', () => {
    assert.deepEqual(runPlan('selective', 2, 0.1), {
      runs: 'everything',
      audited: true,
      reason: 'Selective mode: pull request #2 is in the 10% sampled for audit, so the whole suite runs',
    });
    assert.deepEqual(runPlan('selective', 1, 0.1), {
      runs: 'selection',
      audited: false,
      reason: "Selective mode: pull request #1 isn't in the 10% sampled for audit, so the selection runs",
    });
  });

  test('off a pull request, selective mode runs the selection, and an audit there is one of main', () => {
    assert.deepEqual([runPlan('selective', null, 0.1).runs, runPlan('selective', null, 0.1).audited], ['selection', true]);
  });
});
