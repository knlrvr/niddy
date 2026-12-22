// The audit ledger. An audited run is a full-suite run (on main, or a sampled pull request) that
// niddy also picks a selection for, as if it were running selectively. Any failure in a test
// the selection would have skipped is a raw miss. Each audit adds one line to a JSON lines file:
// the selection, the full suite's result, and every raw miss.
//
// The ledger is append-only. Lines are only ever added at the end; nothing rewrites, reorders or
// drops one, and a raw miss stays on record whatever is learned about it later (classifying it
// as likely flaky is a separate record). Each line carries the SHA-256 of the line before it, so
// an edit to an earlier line breaks the chain, and niddy refuses to append to a broken ledger
// rather than repair it. The classifications of misses (src/classify.ts) go in a file of their
// own, kept the same way.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { testKey, type RunRecord } from './coverage-map.ts';
import type { RunAllReason, Selection } from './select.ts';

/** Version of a ledger line. Lines of an older version stay as they are. */
// 2 added `results`, each test's outcome, which makes the main runs a history to classify by.
// 3 added `time`.
export const LEDGER_SCHEMA = 3;

/** One test in the audited run, with every attempt's status in retry order. */
export type AuditedTest = { id: string; file: string; titlePath: string[]; project: string; attempts: string[] };

/** A test's outcome in one run: flaky when its last attempt passed after a failed one. */
export type TestOutcome = 'passed' | 'failed' | 'flaky' | 'skipped';

/** The full suite's result, by outcome. */
export type SuiteResult = { tests: number; passed: number; failed: number; flaky: number; skipped: number };

export type LedgerEntry = {
  schema: number;
  /** When the audit ran, as an ISO timestamp. */
  recordedAt: string;
  /** The commit the full suite ran on. */
  commit: string;
  /** The branch the selection was made against, and its merge base. */
  base: string;
  mergeBase: string;
  /** The commit of the map the selection used, or null without one. */
  mapCommit: string | null;
  /** The pull request's number, or null for a run on main. */
  pullRequest: number | null;
  /** The run the full suite's records are in. */
  run: string;
  /** The selection niddy would have made. With runAll, every test counts as selected. */
  selection: { runAll: RunAllReason[]; tests: string[]; files: string[]; total: number };
  suite: SuiteResult;
  /**
   * The run's test time (every attempt's duration, summed), its wall-clock time (null when a
   * record has no start time), and the test time of the tests the selection would have skipped.
   * Missing before schema 3.
   */
  time?: { testMs: number; wallMs: number | null; avoidedMs: number };
  /** Each test's outcome, by test ID. Missing from schema 1 lines. */
  results?: Record<string, TestOutcome>;
  /** Every test the selection would have skipped that failed an attempt. */
  misses: AuditedTest[];
  /** SHA-256 of the line before, or null for the first line. */
  prev: string | null;
};

/** A line in one of niddy's append-only files: the ledger, or the classifications of its misses. */
export type ChainLine = { schema: number; prev: string | null };

/** A ledger niddy won't append to, because a line in it was changed or isn't niddy's. */
export class LedgerError extends Error {}

/** The tests in a run's records, each with its attempts in retry order. */
export function auditedTests(records: RunRecord[]): AuditedTest[] {
  const byTest = new Map<string, RunRecord[]>();
  for (const r of records) byTest.set(testKey(r), [...(byTest.get(testKey(r)) ?? []), r]);
  return [...byTest]
    .map(([id, attempts]) => {
      const { file, titlePath, project } = attempts[0].test;
      const statuses = attempts.sort((a, b) => a.attempt.retry - b.attempt.retry).map((a) => a.attempt.status);
      return { id, file, titlePath, project, attempts: statuses };
    })
    .sort((a, b) => `${a.file} ${a.titlePath.join(' ')} ${a.project}`.localeCompare(`${b.file} ${b.titlePath.join(' ')} ${b.project}`));
}

/** A failed attempt: anything that didn't pass and wasn't skipped (failed, timedOut, interrupted). */
export const isFailure = (status: string) => status !== 'passed' && status !== 'skipped';

export function outcome(t: AuditedTest): TestOutcome {
  const last = t.attempts.at(-1) ?? 'failed';
  if (last === 'skipped') return 'skipped';
  if (isFailure(last)) return 'failed';
  return t.attempts.some(isFailure) ? 'flaky' : 'passed';
}

export function suiteResult(tests: AuditedTest[]): SuiteResult {
  const result = { tests: tests.length, passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const t of tests) result[outcome(t)]++;
  return result;
}

/** Each test's outcome, by test ID, for the ledger. */
export function results(tests: AuditedTest[]): Record<string, TestOutcome> {
  return Object.fromEntries(tests.map((t) => [t.id, outcome(t)]));
}

const sameTest = (t: { file: string; titlePath: string[]; project: string }) => `${t.project}\0${t.file}\0${t.titlePath.join('\0')}`;

/**
 * The tests that failed an attempt and that the selection would have skipped. A test counts as
 * selected by its ID, or by project, file and title, since a renamed test file gives its tests
 * new IDs, or by its file running whole. A flaky test is a raw miss too: whether it was only
 * flaky is a later judgment, recorded separately.
 */
export function rawMisses(selection: Selection, tests: AuditedTest[]): AuditedTest[] {
  const selected = selectedBy(selection);
  return tests.filter((t) => t.attempts.some(isFailure) && !selected(t));
}

/** Whether the selection would have run a test: everything does with runAll. */
export function selectedBy(selection: Selection): (t: { id: string; file: string; titlePath: string[]; project: string }) => boolean {
  if (selection.runAll.length) return () => true;
  const ids = new Set(selection.tests.map((t) => t.id));
  const names = new Set(selection.tests.map(sameTest));
  const files = new Set(selection.files.map((f) => f.file));
  return (t) => ids.has(t.id) || names.has(sameTest(t)) || files.has(t.file);
}

/** A run's times, from its records, and the test time of the tests the selection would have skipped. */
export function runTime(records: RunRecord[], selection: Selection): { testMs: number; wallMs: number | null; avoidedMs: number } {
  const selected = selectedBy(selection);
  let testMs = 0;
  let avoidedMs = 0;
  for (const r of records) {
    testMs += r.attempt.durationMs;
    if (!selected({ id: testKey(r), ...r.test })) avoidedMs += r.attempt.durationMs;
  }
  // From the first attempt's start to the last one's end; a loop, as a large run's records are too many to spread.
  let first = Infinity;
  let last = -Infinity;
  for (const { attempt } of records) {
    if (typeof attempt.startedAt !== 'number') return { testMs, wallMs: null, avoidedMs };
    first = Math.min(first, attempt.startedAt);
    last = Math.max(last, attempt.startedAt + attempt.durationMs);
  }
  return { testMs, wallMs: records.length ? last - first : null, avoidedMs };
}

export const lineHash = (line: string) => crypto.createHash('sha256').update(line).digest('hex');

/**
 * An append-only file's lines, checked: each one is a JSON object with a schema, and names the
 * hash of the line before it. Throws a LedgerError at the first line that breaks this. A missing
 * file is an empty one.
 */
export function readLedger<T extends ChainLine = LedgerEntry>(file: string): { lines: string[]; entries: T[] } {
  if (!fs.existsSync(file)) return { lines: [], entries: [] };
  const text = fs.readFileSync(file, 'utf8');
  if (text === '') return { lines: [], entries: [] };
  if (!text.endsWith('\n')) throw new LedgerError(`${file} doesn't end with a newline, so its last line may be cut short.`);
  const lines = text.slice(0, -1).split('\n');
  const entries = lines.map((line, i) => {
    let entry: T;
    try {
      entry = JSON.parse(line);
    } catch {
      throw new LedgerError(`${file}, line ${i + 1}, isn't JSON.`);
    }
    if (typeof entry !== 'object' || entry === null || typeof entry.schema !== 'number') throw new LedgerError(`${file}, line ${i + 1}, isn't a ledger line.`);
    const expected = i === 0 ? null : lineHash(lines[i - 1]);
    if (entry.prev !== expected) {
      throw new LedgerError(`${file}, line ${i + 1}, doesn't follow line ${i}: ${i === 0 ? 'the first line names a line before it' : 'line ' + i + ' was changed after it was written'}.`);
    }
    return entry;
  });
  return { lines, entries };
}

/**
 * Adds an entry at the end of an append-only file, after checking the lines already there, and
 * gives the line it wrote. The file is only ever opened for appending.
 */
export function appendToLedger<T extends ChainLine = LedgerEntry>(file: string, entry: Omit<T, 'prev'>): string {
  const { lines } = readLedger(file);
  const line = JSON.stringify({ ...entry, prev: lines.length ? lineHash(lines.at(-1)!) : null });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${line}\n`);
  return line;
}
