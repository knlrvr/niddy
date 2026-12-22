// niddy's Playwright global setup: clears the records an earlier run left behind, so
// <niddyOutDir>/runs/<run>/ only ever holds the attempts of the latest run. Without it, a failed
// attempt from an old run would still be on file after the test passed first time.
//
//   import { niddyGlobalSetup } from 'niddy/playwright';
//   export default defineConfig({ globalSetup: niddyGlobalSetup, ... });
//
// Shards are separate Playwright runs that may write into the same folder, so a sharded run
// removes only records from its own shard, or from a different shard layout. The other shards'
// records stay. An event recording (runs/<run>/events/) goes with its record.
//
// It also enforces the retention of event recordings: in every run folder, event files older than
// niddyEvents.retainDays (default 14) are deleted, whether or not recording is still on.

import fs from 'node:fs';
import path from 'node:path';
import type { FullConfig } from '@playwright/test';
import { DEFAULT_RETAIN_DAYS } from './events.ts';

type Shard = { index: number; total: number } | null;

/** The run's name: the folder under <niddyOutDir>/runs/ its records go to. */
export function runNameFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.NIDDY_RUN ?? env.NIDDY_MODE ?? 'snapshot';
}

/** Deletes the record files in `runDir` that this run replaces. Returns how many it deleted. */
export function clearRunRecords(runDir: string, shard: Shard): number {
  if (!fs.existsSync(runDir)) return 0;
  let removed = 0;
  const kept = new Set<string>();
  for (const name of fs.readdirSync(runDir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(runDir, name);
    if (shard && isSiblingShard(file, shard)) {
      kept.add(name);
      continue;
    }
    fs.rmSync(file, { force: true });
    removed++;
  }
  // Event recordings share their record's name. One whose record is gone can't be placed in a
  // shard, so it goes too.
  const events = path.join(runDir, 'events');
  if (fs.existsSync(events)) {
    for (const name of fs.readdirSync(events)) if (!kept.has(name)) fs.rmSync(path.join(events, name), { force: true });
  }
  return removed;
}

/**
 * Deletes event recordings older than `retainDays`, by modification time, from every run folder
 * under `runsDir`. Returns how many it deleted.
 */
export function pruneEventRecordings(runsDir: string, retainDays: number, now = Date.now()): number {
  if (!fs.existsSync(runsDir)) return 0;
  const cutoff = now - retainDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const run of fs.readdirSync(runsDir)) {
    const events = path.join(runsDir, run, 'events');
    if (!fs.existsSync(events) || !fs.statSync(events).isDirectory()) continue;
    for (const name of fs.readdirSync(events)) {
      const file = path.join(events, name);
      if (fs.statSync(file).mtimeMs < cutoff) {
        fs.rmSync(file, { force: true });
        removed++;
      }
    }
  }
  return removed;
}

/** The shortest retention any project sharing `outDir` asks for. */
function retainDaysFor(config: FullConfig, outDir: string): number {
  const days = config.projects
    .map((p) => p.use as { niddyOutDir?: string; niddyEvents?: unknown })
    .filter((use) => (use.niddyOutDir ?? '.niddy') === outDir)
    .map((use) => (use.niddyEvents && typeof use.niddyEvents === 'object' ? (use.niddyEvents as { retainDays?: unknown }).retainDays : undefined))
    .filter((d): d is number => typeof d === 'number' && d > 0);
  return days.length ? Math.min(...days) : DEFAULT_RETAIN_DAYS;
}

/** True for a record from another shard of the same layout, which this run must keep. */
function isSiblingShard(file: string, shard: NonNullable<Shard>): boolean {
  try {
    const recorded = (JSON.parse(fs.readFileSync(file, 'utf8')) as { attempt?: { shard?: Shard } }).attempt?.shard;
    return !!recorded && recorded.total === shard.total && recorded.index !== shard.index;
  } catch {
    return false; // unreadable: not a record this run can vouch for
  }
}

export default function niddyGlobalSetup(config: FullConfig): void {
  const shard = config.shard ? { index: config.shard.current, total: config.shard.total } : null;
  // The fixture resolves niddyOutDir against the working directory, and so does this.
  const outDirs = new Set(config.projects.map((p) => (p.use as { niddyOutDir?: string }).niddyOutDir ?? '.niddy'));
  for (const outDir of outDirs) {
    clearRunRecords(path.resolve(outDir, 'runs', runNameFromEnv()), shard);
    pruneEventRecordings(path.resolve(outDir, 'runs'), retainDaysFor(config, outDir));
  }
}
