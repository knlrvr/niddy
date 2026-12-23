// `niddy flake explain <test>`: everything Explain does for one test, as a model the CLI and the
// report render. It reads the test's flake manifest, picks one setting (stress and scope) so
// passing and failing runs are compared under the same conditions, loads and aligns those runs,
// and turns them into ranked hypotheses.
//
// Environments are compared first: an environment hypothesis that holds up (q and effect size)
// leads, above every fact about the app, unless an app hypothesis that holds up separates failing
// from passing runs better. A real environment cause, such as a time zone, separates the runs at
// least as well as anything it leads to; an environment that only partly matches the failures,
// such as a worker slot that chance favoured, can't outrank a fact that matches them better.

import { alignRuns, type Alignment } from './align.ts';
import { compareEnvironments, environmentFacts, type EnvironmentComparison } from './environment.ts';
import { extractFacts, groupHypotheses } from './facts.ts';
import { settingKey, type Execution, type FlakeManifest } from './repro.ts';
import { loadRuns } from './runs.ts';
import { ALPHA, MIN_EFFECT, assess, type Assessed } from './stats.ts';

/** True if `h` holds up: q under ALPHA, the effect size met, and a label above "not enough evidence". */
const holdsUp = (h: Assessed) => h.q < ALPHA && h.effect >= MIN_EFFECT && h.confidence !== 'not enough evidence';

/**
 * The ranked hypotheses with the environment ones that lead moved first: each that holds up and
 * separates the runs at least as well (F − P) as every app hypothesis that holds up. The rest keep
 * their rank.
 */
export function environmentFirst(ranked: readonly Assessed[]): { hypotheses: Assessed[]; environmentLeads: boolean } {
  const bestApp = Math.max(0, ...ranked.filter((h) => h.lead.kind !== 'environment' && holdsUp(h)).map((h) => h.effect));
  const leads = (h: Assessed) => h.lead.kind === 'environment' && holdsUp(h) && h.effect >= bestApp;
  const hypotheses = [...ranked.filter(leads), ...ranked.filter((h) => !leads(h))];
  return { hypotheses, environmentLeads: hypotheses.length > 0 && leads(hypotheses[0]) };
}

export type SettingSummary = { key: string; passed: number; failed: number; executions: number };

export type Explanation = {
  test: FlakeManifest['test'];
  /** The setting compared, and every setting the manifest has. */
  setting: string;
  settings: SettingSummary[];
  /** Runs compared, by outcome, and how many executions (batches) they came from. */
  passed: number;
  failed: number;
  executions: number;
  /** Attempts that couldn't be used, and why. */
  skipped: string[];
  /** Redaction policies of the runs: comparing runs recorded under two would mislead. */
  policies: string[];
  alignment: Alignment;
  /** Environment values that vary across the compared runs, with their counts. */
  environment: EnvironmentComparison[];
  /** Whether an environment hypothesis leads: it holds up, and no app hypothesis separates the runs better. */
  environmentLeads: boolean;
  /** Ranked, each tested and labelled with its confidence. Environment first when it leads. */
  hypotheses: Assessed[];
};

/** Every setting in a manifest, with its counts. */
export function settingsOf(executions: Execution[]): SettingSummary[] {
  const by = new Map<string, SettingSummary>();
  for (const e of executions) {
    const key = settingKey(e.stress, e.scope);
    const s = by.get(key) ?? { key, passed: 0, failed: 0, executions: 0 };
    s.passed += e.passed;
    s.failed += e.failed;
    s.executions++;
    by.set(key, s);
  }
  return [...by.values()];
}

/** The setting to compare: the one asked for, or the one with the most runs on its smaller side. */
export function pickSetting(settings: SettingSummary[], asked?: string): string | null {
  if (asked) return settings.some((s) => s.key === asked) ? asked : null;
  const best = [...settings].sort((a, b) => Math.min(b.passed, b.failed) - Math.min(a.passed, a.failed) || b.passed + b.failed - (a.passed + a.failed))[0];
  return best?.key ?? null;
}

/** Explains one test from its manifest, under `setting` (default: pickSetting's choice). */
export function explain(outDir: string, manifest: FlakeManifest, setting?: string): Explanation {
  const settings = settingsOf(manifest.executions);
  const chosen = pickSetting(settings, setting);
  if (!chosen) throw new Error(setting ? `No batches under ${setting}. The manifest has: ${settings.map((s) => s.key).join(', ') || 'none'}.` : 'The manifest lists no batches yet. Run niddy flake repro first.');
  const executions = manifest.executions.filter((e) => settingKey(e.stress, e.scope) === chosen);
  const loaded = loadRuns(
    outDir,
    executions.map((e) => e.run),
    manifest.test,
  );
  // Runs recorded under another redaction policy hold other text: compare only the commonest's.
  const policyCounts = new Map<string, number>();
  for (const r of loaded.runs) policyCounts.set(r.policy, (policyCounts.get(r.policy) ?? 0) + 1);
  const policy = [...policyCounts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const runs = loaded.runs.filter((r) => r.policy === policy);
  const skipped = [...loaded.skipped, ...loaded.runs.filter((r) => r.policy !== policy).map((r) => `${r.execution}/${r.record}: recorded under redaction policy ${r.policy}, not ${policy}`)];
  const alignment = alignRuns(runs);
  const ranked = assess(alignment, groupHypotheses(alignment, [...environmentFacts(alignment), ...extractFacts(alignment)]));
  const { hypotheses, environmentLeads } = environmentFirst(ranked);
  return {
    test: manifest.test,
    setting: chosen,
    settings,
    passed: runs.filter((r) => r.outcome === 'passed').length,
    failed: runs.filter((r) => r.outcome === 'failed').length,
    executions: new Set(runs.map((r) => r.execution)).size,
    skipped,
    policies: [...policyCounts.keys()],
    alignment,
    environment: compareEnvironments(runs),
    environmentLeads,
    hypotheses,
  };
}
