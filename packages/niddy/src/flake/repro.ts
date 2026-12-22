// `niddy flake repro <test>`: reruns one test until there are enough passing and failing runs to
// compare, with event recording on and optional stress.
//
// Each batch is one Playwright run (--repeat-each, no retries) under a run name of its own, so its
// records and event recordings stay apart from the suite's, and each batch counts as a separate
// execution. The flake manifest, <outDir>/flakes/<test id>.json, lists every batch with the stress
// it ran under and its counts; batches from earlier invocations under the same stress count
// toward the target. Explain reads the manifest, and only ever compares runs under the same stress.

import fs from 'node:fs';
import path from 'node:path';
import type { DoctorTest } from '../doctor-reporter.ts';
import { stressKey, type Stress } from '../stress.ts';

/** Version of the flake manifest format. */
export const MANIFEST_SCHEMA = 1;

/** The minimum runs on each side before Explain reports anything (NIDDY-DOC: 10 and 10). */
export const MIN_RUNS = 10;

export type Execution = {
  /** The run name: the records are in <outDir>/runs/<run>/. */
  run: string;
  stress: Stress | null;
  /** 'file' when the batch ran the test's whole file (--whole-file), so the tests before it ran too. */
  scope?: 'file';
  /** In milliseconds since 1970. */
  startedAt: number;
  passed: number;
  failed: number;
};

export type FlakeManifest = {
  schema: number;
  test: { id: string; file: string; titlePath: string[]; project: string };
  executions: Execution[];
};

/**
 * The tests `query` names: one whose ID it is; else those whose full title (describes and test,
 * joined with ›) or own title is it; else those whose full title contains it. Optionally only in
 * `project`. Skipped tests can't be rerun, so they're left out.
 */
export function findTests(tests: DoctorTest[], query: string, project?: string): DoctorTest[] {
  const candidates = tests.filter((t) => !t.skipped && (!project || t.project === project));
  const byId = candidates.filter((t) => t.id === query);
  if (byId.length) return byId;
  const exact = candidates.filter((t) => t.title === query || t.titlePath.at(-1) === query);
  if (exact.length) return exact;
  return candidates.filter((t) => t.title.includes(query));
}

/** A batch's setting: its stress, and whether it ran the whole file. Only batches of one setting are compared. */
export function settingKey(stress: Stress | null | undefined, scope?: 'file'): string {
  return `${stressKey(stress)}${scope === 'file' ? '-whole-file' : ''}`;
}

/** How many runs on each side, and how many attempts in all, so far under one setting. */
export function totals(executions: Execution[], stress: Stress | null, scope?: 'file'): { passed: number; failed: number; attempts: number; executions: number } {
  const key = settingKey(stress, scope);
  const same = executions.filter((e) => settingKey(e.stress, e.scope) === key);
  const passed = same.reduce((n, e) => n + e.passed, 0);
  const failed = same.reduce((n, e) => n + e.failed, 0);
  return { passed, failed, attempts: passed + failed, executions: same.length };
}

/**
 * The size of the next batch: `batch`, cut so the attempts don't pass `max`. 0 once there are
 * `min` runs on each side, or `max` attempts.
 */
export function nextBatch(sofar: { passed: number; failed: number }, { min, max, batch }: { min: number; max: number; batch: number }): number {
  if (sofar.passed >= min && sofar.failed >= min) return 0;
  return Math.max(0, Math.min(batch, max - sofar.passed - sofar.failed));
}

export type LogicalTest = { file: string; titlePath: string[]; project: string };

/**
 * Whether a record is of `test`. Not by ID: Playwright gives each repeat of a test
 * (--repeat-each) an ID of its own, so the file, title path and project say which test it is.
 */
export function isSameTest(a: LogicalTest, b: LogicalTest): boolean {
  return a.file === b.file && a.project === b.project && a.titlePath.length === b.titlePath.length && a.titlePath.every((t, i) => t === b.titlePath[i]);
}

/** Passed and failed attempts of one test among a run's records. A skipped attempt counts as neither. */
export function countOutcomes(records: { test: LogicalTest; attempt: { status: string } }[], test: LogicalTest): { passed: number; failed: number } {
  let passed = 0;
  let failed = 0;
  for (const r of records) {
    if (!isSameTest(r.test, test)) continue;
    if (r.attempt.status === 'passed') passed++;
    else if (r.attempt.status !== 'skipped') failed++;
  }
  return { passed, failed };
}

export const manifestPath = (outDir: string, testId: string) => path.join(outDir, 'flakes', `${testId}.json`);

/** Every flake manifest in `outDir`. */
export function readManifests(outDir: string): FlakeManifest[] {
  const dir = path.join(outDir, 'flakes');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => readManifest(path.join(dir, f))!);
}

/** The manifests `query` names: by test ID, by full or own title, else by part of the full title. */
export function findManifests(manifests: FlakeManifest[], query: string): FlakeManifest[] {
  const title = (m: FlakeManifest) => m.test.titlePath.join(' › ');
  const byId = manifests.filter((m) => m.test.id === query);
  if (byId.length) return byId;
  const exact = manifests.filter((m) => title(m) === query || m.test.titlePath.at(-1) === query);
  return exact.length ? exact : manifests.filter((m) => title(m).includes(query));
}

export function readManifest(file: string): FlakeManifest | null {
  if (!fs.existsSync(file)) return null;
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as FlakeManifest;
  if (manifest.schema !== MANIFEST_SCHEMA) throw new Error(`${file} is flake manifest schema ${manifest.schema}; this niddy reads schema ${MANIFEST_SCHEMA}.`);
  return manifest;
}

export function writeManifest(file: string, manifest: FlakeManifest): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** A run name for one batch: the test, the stress and a time, so batches never share a folder. */
export function batchRunName(testId: string, stress: Stress | null, now = Date.now(), scope?: 'file'): string {
  return `flake-${testId.slice(0, 12)}-${settingKey(stress, scope)}-${now.toString(36)}`;
}
