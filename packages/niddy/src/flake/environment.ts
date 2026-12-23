// Environment comparison for Explain, done before any app-level hypothesis: if a test fails in
// one time zone, on one runner or with one build, no fact about the app's events is the
// explanation, however well it separates the runs.
//
// For each environment value that varies across the compared runs (from the record's `env`, the
// event recording's browser time zone and locale, and the worker slot and shard), the values
// whose share of failing runs exceeds their share of passing runs form one fact: "browser time
// zone is America/New_York or America/Los_Angeles". It's ranked, grouped and tested like any
// other fact (facts.ts, stats.ts), and an environment hypothesis that holds up leads the list
// unless an app hypothesis separates the runs better (explain.ts).
//
// Choosing the values after seeing the outcomes flatters the Fisher test, so a value counts only
// with at least 3 runs, a key with more distinct values than half the runs (a start time, a
// random port) isn't compared at all, and each fact's p-value is multiplied by the number of
// value sets it was chosen from (a Bonferroni correction for the choice, in stats.ts).

import type { Alignment } from './align.ts';
import type { Fact } from './facts.ts';
import type { FlakeRun } from './runs.ts';

/** How each environment key reads in a fact. Keys not named here aren't compared. */
export const ENVIRONMENT_KEYS: Record<string, string> = {
  browserTimeZone: 'browser time zone',
  browserLocale: 'browser locale',
  browserUtcOffsetMinutes: 'browser UTC offset (minutes)',
  timeZone: 'test process time zone',
  locale: 'test process locale',
  os: 'OS',
  arch: 'CPU architecture',
  node: 'Node',
  cpus: 'CPU count',
  cpuModel: 'CPU',
  memoryGb: 'memory (GB)',
  ci: 'CI provider',
  runner: 'CI runner',
  build: 'build',
  workers: 'workers',
  browser: 'browser version',
  playwright: 'Playwright version',
  workerSlot: 'worker slot',
  shard: 'shard',
};

const MIN_VALUE_RUNS = 3;

/** A run's environment values, as strings. A value that wasn't recorded is left out. */
export function environmentOf(run: FlakeRun): Map<string, string> {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(run.env ?? {})) {
    if (key in ENVIRONMENT_KEYS && value !== null && value !== undefined && typeof value !== 'object') values.set(key, String(value));
  }
  values.set('workerSlot', String(run.parallelIndex));
  if (run.shard) values.set('shard', `${run.shard.index}/${run.shard.total}`);
  return values;
}

export type EnvironmentValue = { value: string; failed: number; passed: number };
export type EnvironmentComparison = { key: string; label: string; values: EnvironmentValue[] };

/** Every environment key that varies across the runs, with each value's failing and passing counts. */
export function compareEnvironments(runs: readonly FlakeRun[]): EnvironmentComparison[] {
  const byKey = new Map<string, Map<string, EnvironmentValue>>();
  for (const run of runs) {
    for (const [key, value] of environmentOf(run)) {
      const values = byKey.get(key) ?? new Map<string, EnvironmentValue>();
      const v = values.get(value) ?? { value, failed: 0, passed: 0 };
      if (run.outcome === 'failed') v.failed++;
      else v.passed++;
      values.set(value, v);
      byKey.set(key, values);
    }
  }
  return [...byKey]
    .filter(([, values]) => values.size > 1)
    .map(([key, values]) => ({ key, label: ENVIRONMENT_KEYS[key], values: [...values.values()].sort((a, b) => b.failed + b.passed - (a.failed + a.passed) || a.value.localeCompare(b.value)) }))
    .sort((a, b) => Object.keys(ENVIRONMENT_KEYS).indexOf(a.key) - Object.keys(ENVIRONMENT_KEYS).indexOf(b.key));
}

/** One fact per varying key: the values failures cluster on. */
export function environmentFacts(alignment: Alignment): Fact[] {
  const runs = alignment.runs;
  const failing = runs.filter((r) => r.outcome === 'failed').length;
  const passing = runs.length - failing;
  if (!failing || !passing) return [];
  const facts: Fact[] = [];
  for (const { key, label, values } of compareEnvironments(runs)) {
    if (values.length > Math.max(2, runs.length / 2)) continue;
    const eligible = values.filter((v) => v.failed + v.passed >= MIN_VALUE_RUNS);
    const chosen = eligible
      .filter((v) => v.failed / failing > v.passed / passing)
      .sort((a, b) => b.failed / (b.failed + b.passed) - a.failed / (a.failed + a.passed) || a.value.localeCompare(b.value));
    if (!chosen.length) continue;
    const set = new Set(chosen.map((v) => v.value));
    const matching = new Set(runs.map((r, i) => (set.has(environmentOf(r).get(key) ?? '') ? i : -1)).filter((i) => i >= 0));
    const names = chosen.map((v) => v.value);
    const text = `${label} is ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`}`;
    // The set was chosen from every non-empty proper subset of the eligible values.
    const choices = Math.max(1, 2 ** eligible.length - 2);
    facts.push({ id: `environment ${key}=${[...set].sort().join('|')}`, kind: 'environment', text, window: 0, runs: matching, choices });
  }
  return facts;
}
