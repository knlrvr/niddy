// Statistics for Explain: guarding against false findings.
//
// One test produces hundreds of candidate facts, so some will look telling by chance. Facts are
// already grouped into hypotheses (facts.ts); each hypothesis then gets:
//
//   - a one-sided Fisher's exact test: how likely is a split at least this lopsided, its lead fact
//     in this many failing runs, if the fact had nothing to do with failing?
//   - for an environment fact, whose values were picked after seeing the outcomes, its p-value
//     times the number of value sets it was picked from;
//   - a Benjamini–Hochberg correction across the test's hypotheses, so the share of false
//     findings among those kept stays under 5%: environment hypotheses, compared as a step of
//     their own, are corrected among themselves, and the rest among themselves;
//   - a minimum effect size: F − P of at least 0.5.
//
// Statistics can't fix samples that are biased or not independent: runs of one batch share a
// machine, a server and its state. So confidence also rests on consistency across separate
// executions (batches, or CI runs), and on reproduction:
//
//   strong                 survives the correction, meets the effect size, holds in at least two
//                          separate executions, and reproduced under `niddy flake repro`
//   suggestive             survives the correction and meets the effect size, but hasn't held in
//                          two executions or reproduced
//   not enough evidence    anything else, and everything while either side has fewer than 10 runs
//
// A split the correction doesn't keep is never more than "not enough evidence": among hundreds of
// candidates, a few always look lopsided by chance, and a test that fails at random must get no
// explanation at all.
//
// Ten runs on each side is the minimum to report anything, not proof of strength.

import type { Alignment } from './align.ts';
import type { Hypothesis } from './facts.ts';

export const ALPHA = 0.05;
export const MIN_EFFECT = 0.5;
export const MIN_EXECUTIONS = 2;
export const MIN_RUNS_EACH = 10;

export type Confidence = 'strong' | 'suggestive' | 'not enough evidence';

const logFactorials: number[] = [0];
function logFactorial(n: number): number {
  for (let i = logFactorials.length; i <= n; i++) logFactorials[i] = logFactorials[i - 1] + Math.log(i);
  return logFactorials[n];
}

const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);

/**
 * One-sided Fisher's exact test for a 2×2 table: `a` failing runs with the fact, `b` failing
 * without, `c` passing with, `d` passing without. The probability, with the margins fixed, of at
 * least `a` failing runs having the fact.
 */
export function fisherOneSided(a: number, b: number, c: number, d: number): number {
  const failing = a + b;
  const withFact = a + c;
  const total = a + b + c + d;
  const denominator = logChoose(total, failing);
  let p = 0;
  for (let x = a; x <= Math.min(failing, withFact); x++) {
    p += Math.exp(logChoose(withFact, x) + logChoose(total - withFact, failing - x) - denominator);
  }
  return Math.min(1, p);
}

/** Benjamini–Hochberg adjusted p-values (q-values), in the order given. */
export function benjaminiHochberg(ps: readonly number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i] as const).sort((x, y) => x[0] - y[0]);
  const q = new Array<number>(m);
  let running = 1;
  for (let rank = m; rank >= 1; rank--) {
    const [p, i] = order[rank - 1];
    running = Math.min(running, (p * m) / rank);
    q[i] = running;
  }
  return q;
}

export type Assessed = Hypothesis & {
  p: number;
  /** After the Benjamini–Hochberg correction. */
  q: number;
  /** Executions with failing runs where the lead fact is in at least half of them, and in a smaller share of passing runs. */
  executionsHolding: number;
  /** Whether it holds in at least one batch of `niddy flake repro`. */
  reproduced: boolean;
  confidence: Confidence;
  /** Why it isn't stronger, in words: what's missing. */
  missing: string[];
};

/** Whether a run folder is a batch of `niddy flake repro`. */
export const isReproBatch = (execution: string) => execution.startsWith('flake-');

/** Tests, corrects and labels each hypothesis. Ranking is unchanged. */
export function assess(alignment: Alignment, hypotheses: readonly Hypothesis[]): Assessed[] {
  const runs = alignment.runs;
  const failingTotal = runs.filter((r) => r.outcome === 'failed').length;
  const passingTotal = runs.length - failingTotal;
  // A lead picked from several candidates after seeing the outcomes (an environment fact's
  // values) pays for the choice, before the correction across hypotheses.
  const ps = hypotheses.map((h) => Math.min(1, fisherOneSided(h.failing.with, h.failing.of - h.failing.with, h.passing.with, h.passing.of - h.passing.with) * (h.lead.choices ?? 1)));
  // Environments are compared as a step of their own, before any fact about the app (environment.ts),
  // so they're their own family: corrected among themselves, not against hundreds of app facts.
  const qs = new Array<number>(ps.length);
  const familySize = new Array<number>(ps.length);
  for (const family of [true, false]) {
    const members = hypotheses.map((h, k) => (((h.lead.kind === 'environment') === family) ? k : -1)).filter((k) => k >= 0);
    benjaminiHochberg(members.map((k) => ps[k])).forEach((q, i) => {
      qs[members[i]] = q;
      familySize[members[i]] = members.length;
    });
  }
  const executions = [...new Set(runs.map((r) => r.execution))];

  return hypotheses.map((h, k) => {
    // Consistency: execution by execution, does the lead fact still tell failing from passing?
    const holding = executions.filter((execution) => {
      const indexes = runs.map((r, i) => (r.execution === execution ? i : -1)).filter((i) => i >= 0);
      const failing = indexes.filter((i) => runs[i].outcome === 'failed');
      const passing = indexes.filter((i) => runs[i].outcome === 'passed');
      if (!failing.length) return false;
      const f = failing.filter((i) => h.lead.runs.has(i)).length / failing.length;
      const p = passing.length ? passing.filter((i) => h.lead.runs.has(i)).length / passing.length : 0;
      return f >= 0.5 && f > p;
    });
    const reproduced = holding.some(isReproBatch);
    const missing: string[] = [];
    if (failingTotal < MIN_RUNS_EACH || passingTotal < MIN_RUNS_EACH) missing.push(`at least ${MIN_RUNS_EACH} failing and ${MIN_RUNS_EACH} passing runs (there are ${failingTotal} and ${passingTotal})`);
    if (h.effect < MIN_EFFECT) missing.push(`a difference of at least ${Math.round(MIN_EFFECT * 100)} points between failing and passing runs (it's ${Math.round(h.effect * 100)})`);
    const significant = qs[k] < ALPHA;
    if (!significant) missing.push(`a split unlikely by chance among ${familySize[k]} candidates (q = ${qs[k].toPrecision(2)}, needs under ${ALPHA})`);
    if (holding.length < MIN_EXECUTIONS) missing.push(`holding in ${MIN_EXECUTIONS} separate executions (it holds in ${holding.length})`);
    if (!reproduced) missing.push('reproducing under niddy flake repro');
    const enoughRuns = failingTotal >= MIN_RUNS_EACH && passingTotal >= MIN_RUNS_EACH;
    const confidence: Confidence = !enoughRuns || h.effect < MIN_EFFECT || !significant ? 'not enough evidence' : missing.length === 0 ? 'strong' : 'suggestive';
    return { ...h, p: ps[k], q: qs[k], executionsHolding: holding.length, reproduced, confidence, missing };
  });
}
