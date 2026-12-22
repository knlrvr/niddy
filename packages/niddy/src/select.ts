// The core lookup: from a pull request's changed files and its map, the tests to run, each with
// the reasons it was picked.
//
// - A changed source file selects every test that touched it. A renamed file is looked up under
//   its old path too, which is where the map knows it from.
// - A deleted file selects every test that touched it in the map, which is the base branch's.
// - A changed test file selects all of its tests. A new test file runs whole: the map has never
//   seen its tests. A renamed one runs whole under its new path, and a deleted one runs nothing.
// - A test whose recording was incomplete runs whenever anything changed: the map can't vouch for
//   what it touched.
// - Any other changed file, one the map doesn't know, runs everything. Later rules (docs-only
//   changes, the import scan, test helpers) narrow that; until they do, niddy runs more.

import { mapPaths, type ChangedFile } from './changed-files.ts';
import type { CoverageMap } from './coverage-map.ts';

export type SelectedTest = {
  id: string;
  /** The test file to run it from: its path in the pull request, if the file was renamed. */
  file: string;
  titlePath: string[];
  project: string;
  reasons: string[];
};

export type Selection = {
  /** Why the whole suite must run. Empty when selection applies. */
  runAll: string[];
  /** Tests from the map. */
  tests: SelectedTest[];
  /** Test files to run whole, because the map doesn't know all their tests. */
  files: { file: string; reasons: string[] }[];
  /** Tests in the map. */
  total: number;
};

// Playwright's default testMatch: **/*.@(spec|test).?(c|m)[jt]s?(x)
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

const describe = (c: ChangedFile) =>
  c.status === 'renamed' ? `${c.oldPath} (renamed to ${c.path})` : `${c.path} (${c.status})`;

export function selectTests(map: CoverageMap, changes: ChangedFile[]): Selection {
  const testFiles = new Set(Object.values(map.tests).map((t) => t.file));
  const reasons = new Map<string, Set<string>>();
  const add = (id: string, reason: string) => reasons.set(id, (reasons.get(id) ?? new Set()).add(reason));
  const files = new Map<string, Set<string>>();
  const addFile = (file: string, reason: string) => files.set(file, (files.get(file) ?? new Set()).add(reason));
  const runAll: string[] = [];
  // Test files this pull request renamed (old path -> new) or deleted.
  const movedTo = new Map<string, string>();
  const deleted = new Set<string>();

  for (const change of changes) {
    const paths = mapPaths(change);
    const asTestFile = paths.filter((p) => testFiles.has(p));
    if (asTestFile.length || TEST_FILE.test(change.path)) {
      if (change.status === 'deleted') {
        deleted.add(change.path);
        continue;
      }
      if (change.status === 'renamed' && change.oldPath) movedTo.set(change.oldPath, change.path);
      // Every test file this pull request adds, renames or edits runs whole: an edited one may
      // have new tests, or renamed ones, that the map doesn't know.
      addFile(change.path, change.status === 'added' ? 'a new test file' : change.status === 'renamed' ? `renamed from ${change.oldPath}` : 'the test file changed');
      continue;
    }

    const touchedBy = paths.flatMap((p) => map.files[p] ?? []);
    if (touchedBy.length === 0) {
      runAll.push(`${describe(change)} isn't in the map, so niddy can't tell which tests it affects`);
      continue;
    }
    const reason = change.status === 'deleted' ? `touched ${change.path}, which this pull request deletes` : `touched ${describe(change)}`;
    for (const id of touchedBy) add(id, reason);
  }

  if (changes.length) {
    for (const [id, t] of Object.entries(map.tests)) if (t.incomplete) add(id, 'its recording was incomplete, so the map may not list everything it touched');
  }

  const tests: SelectedTest[] = [];
  for (const [id, why] of reasons) {
    const t = map.tests[id];
    if (deleted.has(t.file)) continue;
    tests.push({ id, file: movedTo.get(t.file) ?? t.file, titlePath: t.titlePath, project: t.project, reasons: [...why].sort() });
  }
  tests.sort((a, b) => `${a.file} ${a.titlePath.join(' ')} ${a.project}`.localeCompare(`${b.file} ${b.titlePath.join(' ')} ${b.project}`));
  return {
    runAll,
    tests,
    files: [...files].sort(([a], [b]) => a.localeCompare(b)).map(([file, why]) => ({ file, reasons: [...why].sort() })),
    total: Object.keys(map.tests).length,
  };
}

/** The selection as a readable list. */
export function formatSelection(s: Selection, changes: ChangedFile[], header: string): string {
  const out = [`niddy select: ${header}`, ''];
  out.push(`${changes.length} changed file(s):`, ...changes.map((c) => `  ${describe(c)}`), '');
  if (s.runAll.length) {
    // With no map there's nothing to count the suite from.
    out.push(s.total ? `Run all ${s.total} tests:` : 'Run every test:', ...s.runAll.map((r) => `  - ${r}`), '');
    return out.join('\n');
  }
  const wholeFiles = s.files.length ? `, plus ${s.files.length} whole test file(s)` : '';
  out.push(`${s.tests.length} of ${s.total} tests selected${wholeFiles}.`);
  for (const f of s.files) out.push('', `${f.file} (whole file)`, ...f.reasons.map((r) => `    ${r}`));
  let file = '';
  for (const t of s.tests) {
    if (t.file !== file) out.push('', t.file);
    file = t.file;
    out.push(`  ${t.titlePath.join(' › ')}${t.project ? ` [${t.project}]` : ''}`, ...t.reasons.map((r) => `      ${r}`));
  }
  out.push('');
  return out.join('\n');
}
