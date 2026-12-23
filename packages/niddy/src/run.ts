// Running a selection: the file handed to `playwright test --test-list`, and the check after the
// run that the pull request's tests ran on the browser and source maps the map was recorded with.
//
// A test-list line is `[project] › file › describe › title`, the file relative to the config's
// rootDir; a line with only a file runs all of it, in every project. Playwright splits a line on
// › and trims each part, so a test whose title has a › or a line break, or starts or ends with
// a space, can't be named on a line: its whole file runs in its project instead.

import path from 'node:path';
import { mapMismatches, type MapMismatch } from './compatibility.ts';
import { buildMap, type MapMeta, type RunRecord } from './coverage-map.ts';
import type { Selection } from './select.ts';

const nameable = (title: string) => !title.includes('›') && !/[\r\n]/.test(title) && title === title.trim();

/** The lines of a test-list file for a selection. `cwd` is the directory its paths are relative to. */
export function testList(
  selection: { tests: Pick<Selection['tests'][number], 'file' | 'titlePath' | 'project'>[]; files: Pick<Selection['files'][number], 'file'>[] },
  rootDir: string,
  cwd: string,
): string[] {
  const file = (f: string) => path.relative(rootDir, path.resolve(cwd, f)).split(path.sep).join('/');
  const project = (p: string) => (p ? `[${p}] › ` : '');
  const lines = new Set<string>();
  for (const f of selection.files) lines.add(file(f.file));
  for (const t of selection.tests) {
    if (selection.files.some((f) => f.file === t.file)) continue;
    lines.add(t.titlePath.every(nameable) ? `${project(t.project)}${[file(t.file), ...t.titlePath].join(' › ')}` : `${project(t.project)}${file(t.file)}`);
  }
  return [...lines];
}

/**
 * Why the run's records say the map doesn't fit this pull request: the browser it ran on, or how
 * its build wrote source maps. Nothing when there are no records to tell from.
 */
export function afterRunMismatches(meta: MapMeta, records: RunRecord[]): { rule: MapMismatch; reason: string }[] {
  if (records.length === 0) return [];
  const run = buildMap(records, { commit: null, dirty: null, repository: null, run: '', collectorVersion: '', lockfile: null, build: null }).meta;
  return mapMismatches(meta, { browserVersion: run.browserVersion, sourceMapIdentity: run.sourceMapIdentity });
}
