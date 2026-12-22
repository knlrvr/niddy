// Loads a flaky test's runs for Explain: every attempt of the test in the given run folders that
// has an event recording, with its outcome, where it ran, and its events normalized.
//
// Each run folder is one execution: one Playwright invocation, such as one batch of
// `niddy flake repro` or one CI run. Confidence later rests on how many separate executions a
// finding holds across, not only on how many attempts.

import fs from 'node:fs';
import path from 'node:path';
import type { EventsFile } from '../events.ts';
import type { Stress } from '../stress.ts';
import { normalizeEvents, type NormalizeOptions, type NormalRun } from './normalize.ts';
import { isSameTest, type FlakeManifest, type LogicalTest } from './repro.ts';

export type FlakeRun = {
  /** The run folder: the execution this attempt was part of. */
  execution: string;
  /** The record's file name in that folder. */
  record: string;
  outcome: 'passed' | 'failed';
  /** Playwright's status: passed, failed, timedOut or interrupted. */
  status: string;
  retry: number;
  worker: number;
  parallelIndex: number;
  shard: { index: number; total: number } | null;
  earlierTestsInWorker: string[];
  startedAt: number;
  durationMs: number;
  stress: Stress | null;
  /** The record's environment, and the event recording's when it has one. */
  env: Record<string, unknown>;
  /** The redaction policy the events were recorded under. */
  policy: string;
} & NormalRun;

type StoredRecord = {
  test: LogicalTest & { id: string };
  attempt: { status: string; retry: number; worker: number; parallelIndex: number; shard: FlakeRun['shard']; earlierTestsInWorker: string[]; startedAt: number; durationMs: number };
  env?: { [key: string]: unknown };
  events?: { file: string; policy: string } | null;
  stress?: Stress | null;
};

export type LoadedRuns = {
  runs: FlakeRun[];
  /** Attempts that couldn't be used, and why. */
  skipped: string[];
};

/** The test's attempts in each of `runNames` under `outDir`/runs, normalized. A skipped attempt is left out. */
export function loadRuns(outDir: string, runNames: string[], test: LogicalTest, options: NormalizeOptions = {}): LoadedRuns {
  const runs: FlakeRun[] = [];
  const skipped: string[] = [];
  for (const execution of runNames) {
    const dir = path.join(outDir, 'runs', execution);
    if (!fs.existsSync(dir)) {
      skipped.push(`${execution}: the run folder is gone`);
      continue;
    }
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      const record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as StoredRecord;
      if (!record.test || !isSameTest(record.test, test) || record.attempt.status === 'skipped') continue;
      if (!record.events) {
        skipped.push(`${execution}/${name}: no event recording`);
        continue;
      }
      const eventsPath = path.join(dir, record.events.file);
      if (!fs.existsSync(eventsPath)) {
        skipped.push(`${execution}/${name}: its event recording is gone (deleted after retainDays?)`);
        continue;
      }
      const events = JSON.parse(fs.readFileSync(eventsPath, 'utf8')) as EventsFile & { env?: { [key: string]: unknown } };
      const a = record.attempt;
      runs.push({
        execution,
        record: name,
        outcome: a.status === 'passed' ? 'passed' : 'failed',
        status: a.status,
        retry: a.retry,
        worker: a.worker,
        parallelIndex: a.parallelIndex,
        shard: a.shard,
        earlierTestsInWorker: a.earlierTestsInWorker,
        startedAt: a.startedAt,
        durationMs: a.durationMs,
        stress: record.stress ?? null,
        env: { ...(record.env ?? {}), ...(events.env ?? {}) },
        policy: record.events.policy,
        ...normalizeEvents(events, options),
      });
    }
  }
  return { runs, skipped };
}

/** The runs a flake manifest lists. Every batch is loaded; callers compare one stress at a time. */
export function loadManifestRuns(outDir: string, manifest: FlakeManifest, options: NormalizeOptions = {}): LoadedRuns {
  return loadRuns(
    outDir,
    manifest.executions.map((e) => e.run),
    manifest.test,
    options,
  );
}
