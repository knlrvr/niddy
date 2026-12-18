// niddy's Playwright global setup: clears the records an earlier run left behind, so
// <niddyOutDir>/runs/<run>/ only ever holds the attempts of the latest run. Without it, a failed
// attempt from an old run would still be on file after the test passed first time.
//
//   import { niddyGlobalSetup } from 'niddy/playwright';
//   export default defineConfig({ globalSetup: niddyGlobalSetup, ... });
//
// Shards are separate Playwright runs that may write into the same folder, so a sharded run
// removes only records from its own shard, or from a different shard layout. The other shards'
// records stay.

import fs from 'node:fs';
import path from 'node:path';
import type { FullConfig } from '@playwright/test';

type Shard = { index: number; total: number } | null;

/** The run's name: the folder under <niddyOutDir>/runs/ its records go to. */
export function runNameFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.NIDDY_RUN ?? env.NIDDY_MODE ?? 'snapshot';
}

/** Deletes the record files in `runDir` that this run replaces. Returns how many it deleted. */
export function clearRunRecords(runDir: string, shard: Shard): number {
  if (!fs.existsSync(runDir)) return 0;
  let removed = 0;
  for (const name of fs.readdirSync(runDir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(runDir, name);
    if (shard && isSiblingShard(file, shard)) continue;
    fs.rmSync(file, { force: true });
    removed++;
  }
  return removed;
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
  for (const outDir of outDirs) clearRunRecords(path.resolve(outDir, 'runs', runNameFromEnv()), shard);
}
