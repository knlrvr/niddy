// Describes one test attempt for a record: which test it was, and where and when it ran.
//
// Every attempt gets its own record. Retries, repeats (--repeat-each) and the same test in
// another project never overwrite each other, because flake and leftover-state analysis need
// every attempt, failed ones included.

import path from 'node:path';
import type { TestInfo } from '@playwright/test';

/** Version of the record format written to .niddy/runs/<run>/*.json. */
// 3 added `env`: the Playwright and browser versions. 4 added `sourceMaps`: how the maps that
// named project files were written. 5 added `test.tags`. 6 added `attempt.startedAt`. 7 added
// `events`: where the attempt's event recording is, if niddyEvents was on. 8 added `stress`: the
// CPU throttling, latency and workers `niddy flake repro` ran it under. 9 added the environment to
// `env`: OS, Node, CPUs, memory, time zone, locale, CI runner, build and workers.
export const RECORD_SCHEMA = 9;

export type TestIdentity = {
  /** Playwright's test ID: stable across runs for the same file, title path and project. */
  id: string;
  file: string;
  title: string;
  titlePath: string[];
  project: string;
  /** Playwright's tags: from `{ tag }` and from @words in the titles, such as @smoke. */
  tags: string[];
};

export type Attempt = {
  retry: number;
  repeatEachIndex: number;
  status: TestInfo['status'];
  durationMs: number;
  /** When the attempt started, in milliseconds since 1970: with durationMs, a run's wall-clock time. */
  startedAt: number;
  /** Unique per worker process. Playwright starts a new worker after a failure. */
  worker: number;
  /** The worker's slot, 0 to workers - 1. Slots are reused by later worker processes. */
  parallelIndex: number;
  /** As in --shard=index/total (index counts from 1), or null when the run isn't sharded. */
  shard: { index: number; total: number } | null;
  /** IDs of the tests that ran earlier in this worker process, oldest first. */
  earlierTestsInWorker: string[];
};

type AttemptSource = Pick<
  TestInfo,
  'testId' | 'file' | 'title' | 'titlePath' | 'tags' | 'project' | 'retry' | 'repeatEachIndex' | 'status' | 'duration' | 'workerIndex' | 'parallelIndex' | 'config'
>;

export function describeTest(info: AttemptSource, root: string): TestIdentity {
  return {
    id: info.testId,
    file: path.relative(root, info.file).split(path.sep).join('/'),
    title: info.title,
    // titlePath starts with the file; the file is already in `file`.
    titlePath: info.titlePath.slice(1),
    project: info.project.name,
    tags: [...info.tags].sort(),
  };
}

export function describeAttempt(info: AttemptSource, earlierTestsInWorker: readonly string[], startedAt: number): Attempt {
  const shard = info.config.shard;
  return {
    retry: info.retry,
    repeatEachIndex: info.repeatEachIndex,
    status: info.status,
    durationMs: info.duration,
    startedAt,
    worker: info.workerIndex,
    parallelIndex: info.parallelIndex,
    shard: shard ? { index: shard.current, total: shard.total } : null,
    earlierTestsInWorker: [...earlierTestsInWorker],
  };
}

/**
 * The record's file name: readable, and unique per attempt. The test ID tells apart tests whose
 * titles read the same once simplified, and the same test in two projects.
 */
export function recordFileName(test: TestIdentity, attempt: Pick<Attempt, 'retry' | 'repeatEachIndex'>): string {
  const readable = [test.file, test.project, ...test.titlePath]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  const repeat = attempt.repeatEachIndex > 0 ? `-rep${attempt.repeatEachIndex}` : '';
  return `${readable}-${test.id}${repeat}-r${attempt.retry}.json`;
}
