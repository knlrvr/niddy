// What selection saves.
//
// Test time avoided is the sum of the skipped tests' durations. Before a run that's an estimate
// from the map (each test's latest duration there); in an audit it's measured, from the full
// run's records, every attempt included, since a skipped test's retries are skipped too.
//
// Wall-clock time saved is smaller, because tests run in parallel: a minute of test time spread
// over four workers is about fifteen seconds of waiting. niddy estimates it as test time avoided
// times the ratio of wall-clock time to test time in the full runs the ledger has timed, using
// the median ratio so one slow run doesn't move it. It isn't shown until the ledger holds at
// least MIN_TIMED_RUNS such runs. The estimate assumes the selected tests would spread over the
// workers as well as the full suite does; a small selection often spreads worse, so read it as an
// upper end.

import type { LedgerEntry } from './audit.ts';
import type { CoverageMap } from './coverage-map.ts';
import type { Selection } from './select.ts';

/** Timed full runs the ledger needs before niddy estimates wall-clock time saved. */
export const MIN_TIMED_RUNS = 10;

/** Test time the selection avoids, from each map test's latest duration, and the map's total. */
export function timeAvoidedFromMap(map: CoverageMap, selection: Selection): { avoidedMs: number; totalMs: number } {
  const totalMs = Object.values(map.tests).reduce((sum, t) => sum + t.durationMs, 0);
  if (selection.runAll.length) return { avoidedMs: 0, totalMs };
  const ids = new Set(selection.tests.map((t) => t.id));
  const files = new Set(selection.files.map((f) => f.file));
  let avoidedMs = 0;
  for (const [id, t] of Object.entries(map.tests)) if (!ids.has(id) && !files.has(t.file)) avoidedMs += t.durationMs;
  return { avoidedMs, totalMs };
}

/**
 * The median ratio of wall-clock time to test time over the ledger's timed full runs, or null
 * with fewer than MIN_TIMED_RUNS of them. Every audited run is a full one.
 */
export function wallClockRatio(entries: LedgerEntry[]): { runs: number; ratio: number | null } {
  const ratios = entries
    .flatMap((e) => (e.time && e.time.wallMs !== null && e.time.testMs > 0 ? [e.time.wallMs / e.time.testMs] : []))
    .sort((a, b) => a - b);
  const runs = ratios.length;
  if (runs < MIN_TIMED_RUNS) return { runs, ratio: null };
  const mid = Math.floor(runs / 2);
  return { runs, ratio: runs % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2 };
}

/** A duration for people: "850 ms", "4.2 s", "31 min 12 s", "2 h 5 min". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/**
 * The lines niddy prints about time saved, given test time avoided, the total, and the ledger's
 * ratio. `lead` starts the first line, worded for where it's shown, such as "Test time avoided:".
 */
export function timeSavedLines(lead: string, avoidedMs: number, totalMs: number, wall: { runs: number; ratio: number | null }): string[] {
  const lines = [`${lead} ${formatDuration(avoidedMs)} of ${formatDuration(totalMs)} of test time.`];
  lines.push(
    wall.ratio === null
      ? `Wall-clock time isn't estimated until the ledger has ${MIN_TIMED_RUNS} timed full runs; it has ${wall.runs}.`
      : `That's about ${formatDuration(avoidedMs * wall.ratio)} of wall-clock time, from the median ratio of wall-clock to test time (${wall.ratio.toFixed(2)}) in ${wall.runs} full runs.`,
  );
  return lines;
}
