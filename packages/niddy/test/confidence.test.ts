// Unit tests for the miss-rate bound and the audit's fallback rate. The reference values were
// worked out separately, with exact rational arithmetic and bisection, and the 1-in-10 and 5-in-10
// ones match R's binom.test(x, n, alternative = "less").

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { LedgerEntry } from '../src/audit.ts';
import { auditStats, missRateUpperBound, percent } from '../src/confidence.ts';

const close = (actual: number, expected: number, digits = 9) =>
  assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} should be ${expected} to ${digits} decimals`);

describe('missRateUpperBound', () => {
  test('matches exact Clopper–Pearson one-sided 95% bounds', () => {
    for (const [x, n, expected] of [
      [0, 412, 0.007244823656909399],
      [1, 10, 0.39416330243650477],
      [5, 10, 0.7775588989918709],
      [3, 100, 0.07571079374983006],
      [2, 50, 0.12061415542204414],
      [10, 1000, 0.016903175120562504],
      [9, 10, 0.9948838031081763],
    ]) {
      close(missRateUpperBound(x, n), expected);
    }
  });

  test('with no misses it is 1 − 0.05^(1/n), close to the rule of three', () => {
    for (const n of [30, 100, 412, 10_000]) {
      close(missRateUpperBound(0, n), 1 - 0.05 ** (1 / n), 15);
      assert.ok(Math.abs(missRateUpperBound(0, n) - 3 / n) < 0.1 * (3 / n), `within 10% of 3/${n}`);
    }
    // The design doc's example, 0 misses across 412 audited pull requests: 3/412 is 0.73%, the exact bound 0.72%.
    assert.equal(percent(missRateUpperBound(0, 412)), '0.72%');
  });

  test('one miss short of all of them is 0.95^(1/n), and the edges are 1', () => {
    close(missRateUpperBound(99, 100), 0.95 ** (1 / 100));
    assert.equal(missRateUpperBound(4, 4), 1);
    assert.equal(missRateUpperBound(0, 0), 1);
  });

  test('holds up at a million audits, near the Poisson bound, and rises with the misses', () => {
    const bounds = [0, 1, 2, 5, 20].map((x) => missRateUpperBound(x, 1_000_000));
    assert.ok(bounds.every((b, i) => i === 0 || b > bounds[i - 1]));
    // About 10.5/n for 5 misses at 95%.
    assert.ok(Math.abs(bounds[3] * 1_000_000 - 10.51) < 0.01, String(bounds[3] * 1_000_000));
  });

  test('refuses counts that make no sense', () => {
    assert.throws(() => missRateUpperBound(3, 2), RangeError);
    assert.throws(() => missRateUpperBound(-1, 2), RangeError);
    assert.throws(() => missRateUpperBound(1.5, 2), RangeError);
    assert.throws(() => missRateUpperBound(0, 2, 1), RangeError);
  });
});

describe('auditStats', () => {
  const audit = (runAll: string[], misses: number): LedgerEntry =>
    ({
      selection: { runAll: runAll.map((rule) => ({ rule, reason: rule })), tests: [], files: [], total: 3 },
      misses: Array.from({ length: misses }, (_, i) => ({ id: `t${i}`, file: 'a.spec.ts', titlePath: ['t'], project: '', attempts: ['failed'] })),
    }) as unknown as LedgerEntry;

  test('counts audits with a miss among those that would have skipped tests, and the rest as fallbacks', () => {
    const stats = auditStats([audit([], 0), audit([], 2), audit([], 0), audit(['config'], 0), audit(['dependencies', 'map-lockfile', 'dependencies'], 0)]);
    assert.deepEqual({ ...stats, upperBound: undefined }, {
      audits: 5,
      selective: 3,
      withMisses: 1,
      upperBound: undefined,
      fallback: 2,
      fallbackRules: { config: 1, dependencies: 1, 'map-lockfile': 1 },
    });
    // Two misses in one audit are one audit with a miss.
    close(stats.upperBound, missRateUpperBound(1, 3));
  });

  test('with no audit that skipped anything, nothing is known', () => {
    assert.equal(auditStats([audit(['no-map'], 0)]).upperBound, 1);
    assert.equal(auditStats([]).upperBound, 1);
  });
});
