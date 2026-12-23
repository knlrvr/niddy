// The core lookup: from a pull request's changed files and its map, the tests to run, each with
// the reasons it was picked.
//
// - A changed source file selects every test that touched it. A renamed file is looked up under
//   its old path too, which is where the map knows it from.
// - A deleted file selects every test that touched it in the map, which is the base branch's.
// - A changed test file selects all of its tests. A new test file runs whole: the map has never
//   seen its tests. A renamed one runs whole under its new path, and a deleted one runs nothing.
// - A test whose recording was incomplete runs whenever anything but docs changed: the map can't
//   vouch for what it touched.
// - A change a safety rule covers (dependencies, config, global CSS, assets, server code; see
//   safety.ts) runs everything, even if the map knows the file.
// - Tests tagged with an always-run tag (@smoke by default) run in every selection.
// - A docs file the map doesn't know adds nothing: one matching the config's `docs` globs, or
//   Markdown outside the project directory.
// - In a monorepo (workspace.ts), a file the map doesn't know in another package adds nothing if
//   the project neither depends on that package nor reaches it otherwise. One in a package the
//   project depends on runs everything: its code can run in the tests, on the server or in the
//   build. niddy itself is such a package in niddy's own repo, under its own rule.
// - Any other file the map doesn't know (a new file, a type-only file, a CSS module) links
//   through the files that import it: it selects the tests that touched its importers, found
//   through the import scan (imports.ts), and test files that import it run whole. That's how a
//   test helper selects every spec that imports it, directly or through other helpers. Every chain of
//   importers has to reach the map or a test file. If one ends at a file no test ran, or nothing
//   imports it, or the file was deleted, everything runs.
// - A file the map knows that server code also imports (a server component, a route handler),
//   other than through a 'use client' module, runs everything: the map only knows its browser
//   side, and the tests that saw what it rendered on the server aren't in it.

import { mapPaths, type ChangedFile } from './changed-files.ts';
import type { MapMismatch } from './compatibility.ts';
import type { Override } from './overrides.ts';
import { defaults, matchesAny, type ResolvedConfig } from './config.ts';
import type { CoverageMap, MapTest } from './coverage-map.ts';
import { safetyRule, type SafetyRule } from './safety.ts';
import type { PackageScope } from './workspace.ts';

/**
 * Why the whole suite runs: a person asked (overrides.ts), a safety rule, a file the map doesn't
 * know, no map at all, a map that no longer matches the build (compatibility.ts), or a suite
 * Playwright can't list.
 */
export type RunAllReason = {
  rule: SafetyRule | MapMismatch | Override['rule'] | 'workspace-package' | 'niddy' | 'not-in-map' | 'no-map' | 'no-listing';
  reason: string;
};

export type SelectedTest = {
  id: string;
  /** The test file to run it from: its path in the pull request, if the file was renamed. */
  file: string;
  titlePath: string[];
  project: string;
  reasons: string[];
};

export type Selection = {
  /** Why the whole suite must run, one entry per change that forced it. Empty when selection applies. */
  runAll: RunAllReason[];
  /** Tests from the map. */
  tests: SelectedTest[];
  /** Test files to run whole, because the map doesn't know all their tests. */
  files: { file: string; reasons: string[] }[];
  /** Changed files that add no tests, and why. */
  ignored: { file: string; reason: string }[];
  /** Tests in the map. */
  total: number;
};

// Playwright's default testMatch: **/*.@(spec|test).?(c|m)[jt]s?(x)
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

export const describeChange = (c: ChangedFile) =>
  c.status === 'renamed' ? `${c.oldPath} (renamed to ${c.path})` : `${c.path} (${c.status})`;

const MARKDOWN = /\.(md|markdown)$/i;

/** True if a test has one of `tags`. Maps from before tags were recorded have @words in titles. */
function hasTag(t: MapTest, tags: string[]): string | undefined {
  if (t.tags) return tags.find((tag) => t.tags!.includes(tag));
  const words = new Set(t.titlePath.flatMap((title) => title.split(/\s+/)));
  return tags.find((tag) => words.has(tag));
}

export type SelectOptions = {
  /** A changed file's text, by project path, for the rules that look inside (default: none). */
  read?: (projectPath: string) => string | null;
  /** The files that import a file, by project path, from the import scan (default: none known). */
  importersOf?: (projectPath: string) => string[];
  /** Where a path outside the project sits in the monorepo (default: unknown, so the usual rules apply). */
  scopeOf?: (projectPath: string) => PackageScope;
};

/** One reason per package the project depends on, naming its changed files. */
function dependencyReasons(byPackage: Map<string, { scope: Extract<PackageScope, { kind: 'dependency' }>; changes: ChangedFile[] }>): RunAllReason[] {
  return [...byPackage.values()].map(({ scope, changes }) => {
    const shown = changes.slice(0, 3).map(describeChange).join(', ');
    const files = changes.length > 3 ? `${shown} and ${changes.length - 3} more` : shown;
    const pkg = scope.package;
    if (pkg.name === 'niddy') {
      return { rule: 'niddy', reason: `niddy itself changed (${files}): it records the map and picks the tests, so the map can't vouch for the change` };
    }
    const via = scope.via.length ? ` through ${scope.via.join(' → ')}` : '';
    return {
      rule: 'workspace-package',
      reason: `${pkg.name} (${pkg.repoDir}) changed (${files}): this project depends on it${via}, and a package's code can run in the tests, on the server or in the build, where the map doesn't see it`,
    };
  });
}

/**
 * A change the map doesn't know, outside the project: ignored if every path is in a package the
 * project doesn't reach, a reason to run everything if one is in a package it depends on, or null
 * for the usual rules.
 */
function workspaceRule(change: ChangedFile, scopeOf: (p: string) => PackageScope): { ignore: string } | { dependency: Extract<PackageScope, { kind: 'dependency' }> } | null {
  const scopes = mapPaths(change).map(scopeOf);
  const dependency = scopes.find((s) => s.kind === 'dependency');
  if (dependency) return { dependency };
  if (scopes.every((s) => s.kind === 'unrelated')) {
    const names = [...new Set(scopes.map((s) => (s.kind === 'unrelated' ? `${s.package.name ?? s.package.repoDir} (${s.package.repoDir})` : '')))];
    return { ignore: `in ${names.join(' and ')}, a package this project doesn't depend on or reach` };
  }
  return null;
}

/** Tests by ID, and test files to run whole, each with its reason. */
type Link = { ok: true; tests: Map<string, string>; testFiles: Map<string, string> } | { ok: false; reason: RunAllReason };

/**
 * Follows a file the map doesn't know up through its importers. Each importer the map knows gives
 * its tests (keyed to the reason), each test file that imports it runs whole, and an importer the
 * map doesn't know is followed further. Fails if a chain ends without reaching either.
 */
function linkThroughImporters(
  change: ChangedFile,
  map: CoverageMap,
  isTestFile: (p: string) => boolean,
  importersOf: (p: string) => string[],
  ruleFor: (p: string) => RunAllReason | null,
): Link {
  const start = change.path;
  const through = new Map<string, string>(); // file -> the file it imports on the way to `start`
  const queue = [start];
  const tests = new Map<string, string>();
  const testFiles = new Map<string, string>();
  const chain = (file: string) => {
    const hops: string[] = [];
    for (let f = through.get(file); f && f !== start; f = through.get(f)) hops.push(f);
    return hops.length ? ` through ${hops.join(' → ')}` : '';
  };
  while (queue.length) {
    const file = queue.shift()!;
    if (file !== start) {
      if (isTestFile(file)) {
        testFiles.set(file, `it imports ${describeChange(change)}${chain(file)}`);
        continue;
      }
      if (map.files[file]?.length) {
        const reason = `touched ${file}, which imports ${describeChange(change)}${chain(file)}`;
        for (const id of map.files[file]) if (!tests.has(id)) tests.set(id, reason);
        continue;
      }
      // An importer the map doesn't know may be one the safety rules cover, such as a server component.
      const rule = ruleFor(file);
      if (rule) {
        const why = rule.reason.slice(rule.reason.indexOf(': ') + 2);
        return { ok: false, reason: { rule: rule.rule, reason: `${describeChange(change)} is imported${chain(file)} by ${file}: ${why}` } };
      }
    }
    const importers = importersOf(file);
    if (importers.length === 0) {
      const why =
        file === start
          ? `${describeChange(change)} isn't in the map, and nothing in the project imports it`
          : `${describeChange(change)} is imported${chain(file)} by ${file}, which no test ran and nothing imports`;
      return { ok: false, reason: { rule: 'not-in-map', reason: why } };
    }
    for (const importer of importers) {
      if (through.has(importer) || importer === start) continue;
      through.set(importer, file);
      queue.push(importer);
    }
  }
  return { ok: true, tests, testFiles };
}

const CLIENT_DIRECTIVE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/;

/**
 * Whether a file the map knows also runs on the server, where coverage can't see it: whether a
 * chain of importers reaches server code (a server component, a route handler; see safety.ts)
 * without passing a 'use client' module. A client module's code runs in the browser too, so the
 * map has it; a shared module imported straight from a server component, like a price formatter,
 * also runs there unseen, and the tests that saw its output on the server aren't in the map.
 */
function serverUse(
  change: ChangedFile,
  isTestFile: (p: string) => boolean,
  importersOf: (p: string) => string[],
  read: (p: string) => string | null,
  ruleFor: (p: string) => RunAllReason | null,
): RunAllReason | null {
  const isClient = (p: string) => CLIENT_DIRECTIVE.test(read(p) ?? '');
  const start = change.path;
  if (change.status === 'deleted' || isClient(start)) return null;
  const through = new Map<string, string>();
  const queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    for (const importer of importersOf(file)) {
      if (through.has(importer) || importer === start || isTestFile(importer)) continue;
      through.set(importer, file);
      const rule = ruleFor(importer);
      if (rule) {
        const hops: string[] = [];
        for (let f = file; f !== start; f = through.get(f)!) hops.unshift(f);
        const via = hops.length ? ` through ${hops.join(' → ')}` : '';
        const why = rule.reason.slice(rule.reason.indexOf(': ') + 2);
        return { rule: rule.rule, reason: `${describeChange(change)} is in the map, but it's also imported${via} by ${importer}: ${why}` };
      }
      if (!isClient(importer)) queue.push(importer);
    }
  }
  return null;
}

export function selectTests(
  map: CoverageMap,
  changes: ChangedFile[],
  config: Pick<ResolvedConfig, 'alwaysRunTags' | 'docs' | 'runEverything'> = defaults,
  options: SelectOptions = {},
): Selection {
  const inMap = (c: ChangedFile) => mapPaths(c).some((p) => (map.files[p]?.length ?? 0) > 0);
  const read = options.read ?? (() => null);
  const testFiles = new Set(Object.values(map.tests).map((t) => t.file));
  const reasons = new Map<string, Set<string>>();
  const add = (id: string, reason: string) => reasons.set(id, (reasons.get(id) ?? new Set()).add(reason));
  const files = new Map<string, Set<string>>();
  const addFile = (file: string, reason: string) => files.set(file, (files.get(file) ?? new Set()).add(reason));
  const runAll: RunAllReason[] = [];
  // Test files this pull request renamed (old path -> new) or deleted.
  const movedTo = new Map<string, string>();
  const deleted = new Set<string>();
  const ignored: Selection['ignored'] = [];
  let codeChanged = false;
  const byPackage = new Map<string, { scope: Extract<PackageScope, { kind: 'dependency' }>; changes: ChangedFile[] }>();

  const isTestFile = (p: string) => testFiles.has(p) || TEST_FILE.test(p);
  for (const change of changes) {
    const paths = mapPaths(change);
    const asTestFile = paths.filter((p) => testFiles.has(p));
    // A file in another package, before any rule that looks at names: another app's package.json
    // or test file isn't this project's. A runEverything glob still wins.
    if (options.scopeOf && !asTestFile.length && !inMap(change) && paths.every((p) => p.startsWith('../'))) {
      const repoPaths = change.oldRepoPath ? [change.oldRepoPath, change.repoPath] : [change.repoPath];
      // Docs keep their own rule below, wherever they are.
      const docs = repoPaths.every((p) => matchesAny(p, config.docs)) || paths.every((p) => MARKDOWN.test(p));
      const forced = repoPaths.some((p) => matchesAny(p, config.runEverything));
      const scoped = docs || forced ? null : workspaceRule(change, options.scopeOf);
      if (scoped && 'ignore' in scoped) {
        ignored.push({ file: change.path, reason: scoped.ignore });
        continue;
      }
      if (scoped) {
        codeChanged = true;
        const key = scoped.dependency.package.dir;
        if (!byPackage.has(key)) byPackage.set(key, { scope: scoped.dependency, changes: [] });
        byPackage.get(key)!.changes.push(change);
        continue;
      }
    }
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

    const rule = safetyRule(change, { runEverything: config.runEverything, inMap, read });
    if (rule) {
      codeChanged = true;
      runAll.push(rule);
      continue;
    }

    const touchedBy = paths.flatMap((p) => map.files[p] ?? []);
    if (touchedBy.length === 0) {
      const repoPaths = change.oldRepoPath ? [change.oldRepoPath, change.repoPath] : [change.repoPath];
      if (repoPaths.every((p) => matchesAny(p, config.docs))) {
        ignored.push({ file: change.path, reason: 'docs' });
        continue;
      }
      if (paths.every((p) => p.startsWith('../') && MARKDOWN.test(p))) {
        ignored.push({ file: change.path, reason: 'Markdown outside the project' });
        continue;
      }
      codeChanged = true;
      if (change.status === 'deleted' || !options.importersOf) {
        runAll.push({ rule: 'not-in-map', reason: `${describeChange(change)} isn't in the map, so niddy can't tell which tests it affects` });
        continue;
      }
      // Importers have project paths only, so the config's globs (from the repo root) don't apply to them.
      const ruleFor = (p: string) => safetyRule({ status: 'modified', path: p, repoPath: p }, { runEverything: [], inMap, read });
      const link = linkThroughImporters(change, map, isTestFile, options.importersOf, ruleFor);
      if (!link.ok) {
        runAll.push(link.reason);
        continue;
      }
      for (const [id, reason] of link.tests) add(id, reason);
      for (const [file, reason] of link.testFiles) addFile(file, reason);
      continue;
    }
    codeChanged = true;
    if (options.importersOf) {
      const ruleFor = (p: string) => safetyRule({ status: 'modified', path: p, repoPath: p }, { runEverything: [], inMap, read });
      const server = serverUse(change, isTestFile, options.importersOf, read, ruleFor);
      if (server) {
        runAll.push(server);
        continue;
      }
    }
    const reason = change.status === 'deleted' ? `touched ${change.path}, which this pull request deletes` : `touched ${describeChange(change)}`;
    for (const id of touchedBy) add(id, reason);
  }

  runAll.push(...dependencyReasons(byPackage));

  // A test file change counts as code too.
  if (codeChanged || files.size || deleted.size) {
    for (const [id, t] of Object.entries(map.tests)) if (t.incomplete) add(id, 'its recording was incomplete, so the map may not list everything it touched');
  }
  for (const [id, t] of Object.entries(map.tests)) {
    const tag = hasTag(t, config.alwaysRunTags);
    if (tag) add(id, `tagged ${tag}, which always runs`);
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
    ignored,
    total: Object.keys(map.tests).length,
  };
}

/** The selection as a readable list. */
export function formatSelection(s: Selection, changes: ChangedFile[], header: string): string {
  const out = [`niddy select: ${header}`, ''];
  const ignoredWhy = new Map(s.ignored.map((i) => [i.file, i.reason]));
  out.push(`${changes.length} changed file(s):`, ...changes.map((c) => `  ${describeChange(c)}${ignoredWhy.has(c.path) ? `: ${ignoredWhy.get(c.path)}, adds no tests` : ''}`), '');
  if (s.runAll.length) {
    // With no map there's nothing to count the suite from.
    out.push(s.total ? `Run all ${s.total} tests:` : 'Run every test:', ...s.runAll.map((r) => `  - ${r.reason} [${r.rule}]`), '');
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
