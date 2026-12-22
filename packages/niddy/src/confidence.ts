// How far the audit lets anyone trust selection: an upper bound on the miss rate, and how often
// selection gave up and ran everything.
//
// The miss rate is per audit: of the audits where niddy would have skipped tests, the share with
// at least one raw miss. Audits where it would have run the whole suite can't miss, so they'd
// only make selection look safer than it is; they count toward the fallback rate instead. The
// bound is the exact binomial (Clopper–Pearson) one-sided upper bound: the largest miss rate under
// which seeing this few misses would still happen 5% of the time. With no misses in n audits it
// is 1 − 0.05^(1/n), which the rule of three approximates as 3/n.

import type { LedgerEntry } from './audit.ts';

/**
 * The exact one-sided upper confidence bound on a binomial rate, from `misses` in `trials`. With
 * no trials it is 1: nothing is known yet.
 */
export function missRateUpperBound(misses: number, trials: number, confidence = 0.95): number {
  if (!Number.isInteger(misses) || !Number.isInteger(trials) || misses < 0 || trials < 0 || misses > trials) {
    throw new RangeError(`A miss count needs whole numbers with 0 ≤ misses ≤ trials, not ${misses} of ${trials}.`);
  }
  if (!(confidence > 0 && confidence < 1)) throw new RangeError(`Confidence must be between 0 and 1, not ${confidence}.`);
  const alpha = 1 - confidence;
  if (misses === trials) return 1;
  if (misses === 0) return 1 - alpha ** (1 / trials);
  // P(X ≤ misses) falls as the rate rises: find the rate where it reaches alpha.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200 && hi - lo > 1e-15; i++) {
    const mid = (lo + hi) / 2;
    if (logBinomialCdf(misses, trials, mid) > Math.log(alpha)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** log P(X ≤ x) for X ~ Binomial(n, p), summed in log space so large n doesn't underflow. */
function logBinomialCdf(x: number, n: number, p: number): number {
  let term = n * Math.log1p(-p);
  const step = Math.log(p) - Math.log1p(-p);
  let max = term;
  const terms = [term];
  for (let k = 0; k < x; k++) {
    term += Math.log((n - k) / (k + 1)) + step;
    terms.push(term);
    if (term > max) max = term;
  }
  return max + Math.log(terms.reduce((sum, t) => sum + Math.exp(t - max), 0));
}

export type AuditStats = {
  audits: number;
  /** Audits where niddy would have skipped tests: the trials for the bound. */
  selective: number;
  /** Of those, the ones with at least one raw miss. */
  withMisses: number;
  /** The 95% upper bound on the share of selective audits with a miss. */
  upperBound: number;
  /** Audits where niddy would have run the whole suite, and how many each rule forced. */
  fallback: number;
  fallbackRules: Record<string, number>;
};

export function auditStats(entries: LedgerEntry[]): AuditStats {
  const selective = entries.filter((e) => e.selection.runAll.length === 0);
  const withMisses = selective.filter((e) => e.misses.length > 0).length;
  const fallbackRules: Record<string, number> = {};
  for (const e of entries) for (const rule of new Set(e.selection.runAll.map((r) => r.rule))) fallbackRules[rule] = (fallbackRules[rule] ?? 0) + 1;
  return {
    audits: entries.length,
    selective: selective.length,
    withMisses,
    upperBound: missRateUpperBound(withMisses, selective.length),
    fallback: entries.length - selective.length,
    fallbackRules,
  };
}

/** A rate as a percentage for people: two decimals below 10%, one above. */
export const percent = (rate: number) => `${(rate * 100).toFixed(rate < 0.1 ? 2 : 1)}%`;
