// What Explain knows, for the rest of niddy: which tests `niddy flake repro` has seen both pass
// and fail, their most likely explanation, and the files a cluster of flaky tests points at.
//
// Miss classification (classify.ts) counts a test repro has seen flake as likely flaky; pull
// request reports mark it as known flaky with its explanation; and `flake clusters` names the
// files every test of a cluster touched and no stable test did.

import type { CoverageMap } from '../coverage-map.ts';
import { explain } from './explain.ts';
import { readManifests, type FlakeManifest } from './repro.ts';
import { isExplanation, type Cluster } from './report.ts';

/** A test's runs under `flake repro`, every setting together. */
export type ReproHistory = { passed: number; failed: number };

/** Every test with a flake manifest, by test ID. */
export function reproHistory(outDir: string, manifests: FlakeManifest[] = readManifests(outDir)): Map<string, ReproHistory> {
  const by = new Map<string, ReproHistory>();
  for (const m of manifests) {
    const h = { passed: 0, failed: 0 };
    for (const e of m.executions) {
      h.passed += e.passed;
      h.failed += e.failed;
    }
    by.set(m.test.id, h);
  }
  return by;
}

/** Whether repro has seen the test both pass and fail. */
export const reproducedFlaky = (h: ReproHistory | null | undefined): h is ReproHistory => !!h && h.passed > 0 && h.failed > 0;

/** The test's most likely explanation, with its label, or null if none has enough evidence or it can't be explained. */
export function explanationFor(outDir: string, id: string, manifests: FlakeManifest[] = readManifests(outDir)): string | null {
  const manifest = manifests.find((m) => m.test.id === id);
  if (!manifest) return null;
  try {
    const top = explain(outDir, manifest).hypotheses[0];
    return top && isExplanation(top) ? `${top.lead.text} (${top.confidence})` : null;
  } catch {
    return null;
  }
}

/**
 * Files every test of the cluster touched and no stable test did: where to look first. Stable
 * means in the map and not seen to flake (`flaky` holds the IDs that were). Tests the map doesn't
 * have are left out; with none of the cluster's tests in the map, there's nothing to point at.
 */
export function clusterFiles(cluster: Pick<Cluster, 'tests'>, map: CoverageMap, flaky: ReadonlySet<string>): string[] {
  const tests = cluster.tests.map((t) => map.tests[t.id]).filter(Boolean);
  if (!tests.length) return [];
  const shared = tests.slice(1).reduce((acc, t) => acc.filter((f) => t.touched.includes(f)), [...tests[0].touched]);
  return shared.filter((file) => (map.files[file] ?? []).every((id) => flaky.has(id) || cluster.tests.some((t) => t.id === id))).sort();
}
