// Classifying raw misses: likely flaky, likely regression, or unclear. A label never erases a
// miss. It goes in a file of its own (classifications.jsonl, kept append-only like the ledger),
// the raw miss stays in the ledger, and reports show both counts.
//
// A miss is classified when its audit runs, from that test's history on main: the outcomes it
// had in earlier ledger lines without a pull request number, where it ran and wasn't skipped.
// The rules, in order:
//
// 1. It failed (or was flaky) in every one of at least MIN_HISTORY earlier main runs: unclear.
//    It was already failing on main, so this change didn't break it, but that isn't a flake.
// 2. `niddy flake repro` has seen it both pass and fail (src/flake/history.ts): likely flaky.
//    Rerunning it under the same code is stronger evidence than main's history.
// 3. It failed, then passed on retry, in this run, and either main has fewer than MIN_HISTORY
//    runs of it or it has failed there before: likely flaky.
// 4. Fewer than MIN_HISTORY earlier main runs: unclear. Too little history to say.
// 5. It failed in at least two earlier main runs: likely flaky.
// 6. It passed every earlier main run, and failed on every attempt here: likely regression.
// 7. Anything else (one earlier failure, or a retry that passed after a clean history): unclear.
//
// A regression in a test that is sometimes flaky looks just like a flake, which is why the raw
// count is always shown beside these labels.

import { outcome, type AuditedTest, type LedgerEntry, type TestOutcome } from './audit.ts';

/** The earlier main runs of a test needed before its history can say anything. */
export const MIN_HISTORY = 5;

export const CLASSIFICATION_SCHEMA = 1;

export type MissLabel = 'likely flaky' | 'likely regression' | 'unclear';

export type Classification = {
  label: MissLabel;
  /** Why, in a sentence that follows the label. */
  reason: string;
  evidence: { mainRuns: number; failingRuns: number; flakyInRun: boolean; repro?: { passed: number; failed: number } };
};

/** A test's runs under `niddy flake repro`, if it has any. */
export type ReproRuns = { passed: number; failed: number } | null | undefined;

/** One line of classifications.jsonl: a label for one miss in one ledger line. */
export type ClassificationEntry = Classification & {
  schema: number;
  classifiedAt: string;
  /** The SHA-256 of the ledger line the miss is in, and the test's ID. */
  ledgerLine: string;
  test: string;
  prev: string | null;
};

const runs = (n: number) => `${n} earlier main run${n === 1 ? '' : 's'}`;

/** A test's outcomes in the ledger's main runs (no pull request number) where it ran and wasn't skipped. */
export function mainHistory(entries: LedgerEntry[], id: string): TestOutcome[] {
  return entries
    .filter((e) => e.pullRequest === null && e.results && id in e.results)
    .map((e) => e.results![id])
    .filter((o) => o !== 'skipped');
}

/**
 * Known flaky on main: it passed on retry in a main run, or it failed in some main runs and passed
 * in others. Gives the main runs it ran in and how many it didn't pass cleanly, or null.
 */
export function knownFlaky(entries: LedgerEntry[], id: string, repro?: ReproRuns): { mainRuns: number; failingRuns: number; repro?: { passed: number; failed: number } } | null {
  const history = mainHistory(entries, id);
  const flaky = history.includes('flaky') || (history.includes('failed') && history.includes('passed'));
  const reproduced = !!repro && repro.passed > 0 && repro.failed > 0;
  if (!flaky && !reproduced) return null;
  return { mainRuns: history.length, failingRuns: history.filter((o) => o !== 'passed').length, ...(reproduced ? { repro: { passed: repro.passed, failed: repro.failed } } : {}) };
}

/** A label for a miss, from the ledger lines before the one it's in. */
export function classifyMiss(miss: AuditedTest, earlier: LedgerEntry[], repro?: ReproRuns): Classification {
  const history = mainHistory(earlier, miss.id);
  const n = history.length;
  const k = history.filter((o) => o !== 'passed').length;
  const flakyInRun = outcome(miss) === 'flaky';
  const reproduced = !!repro && repro.passed > 0 && repro.failed > 0;
  const evidence = { mainRuns: n, failingRuns: k, flakyInRun, ...(reproduced ? { repro: { passed: repro.passed, failed: repro.failed } } : {}) };
  const label = (l: MissLabel, reason: string): Classification => ({ label: l, reason, evidence });

  if (n >= MIN_HISTORY && k === n) return label('unclear', `it failed in all ${runs(n)}, so it was already failing on main`);
  if (reproduced) return label('likely flaky', `niddy flake repro saw it fail in ${repro.failed} of ${repro.failed + repro.passed} runs and pass in the rest`);
  if (flakyInRun && (n < MIN_HISTORY || k > 0)) {
    return label('likely flaky', `it failed, then passed on retry in the same run${k ? `, and failed in ${k} of ${runs(n)}` : ''}`);
  }
  if (n < MIN_HISTORY) return label('unclear', `main has only ${runs(n)} of this test, fewer than ${MIN_HISTORY}`);
  if (k >= 2) return label('likely flaky', `it failed in ${k} of ${runs(n)}`);
  if (k === 0 && !flakyInRun) return label('likely regression', `it passed all ${runs(n)}, and failed on every attempt here`);
  return label('unclear', flakyInRun ? `it passed on retry, but it passed all ${runs(n)}` : `it failed in only 1 of ${runs(n)}`);
}

export type MissCounts = { audits: number; raw: number; 'likely flaky': number; 'likely regression': number; unclear: number };

/**
 * The raw miss count across the ledger, and the same misses by label. A miss's latest label
 * counts; one with none (from before classifications were kept) counts as unclear.
 */
export function missCounts(lines: string[], entries: LedgerEntry[], classifications: ClassificationEntry[], hash: (line: string) => string): MissCounts {
  const latest = new Map(classifications.map((c) => [`${c.ledgerLine} ${c.test}`, c.label]));
  const counts: MissCounts = { audits: entries.length, raw: 0, 'likely flaky': 0, 'likely regression': 0, unclear: 0 };
  entries.forEach((e, i) => {
    const line = hash(lines[i]);
    for (const m of e.misses) {
      counts.raw++;
      counts[latest.get(`${line} ${m.id}`) ?? 'unclear']++;
    }
  });
  return counts;
}
