// Dependency expansion: Playwright tests aren't always independent, so a selection grows to what
// its tests need to run as they did when the map was recorded. In v1 it's deliberately blunt:
//
// - A test in a serial group (test.describe.serial) brings the whole group.
// - A test in a file with beforeAll/afterAll hooks, worker-scoped fixtures (in the file or a
//   helper it imports), or test.describe.configure({ mode: 'serial' }) brings the whole file.
// - A test selected in a Chromium project is selected in every non-Chromium project that has
//   it, and a changed file that branches on the browser (browsers.ts) runs every test in those
//   projects: niddy records Chromium only.
// - Any test brings the projects its project depends on, and their dependencies, plus their
//   teardown projects: setup projects run whenever a test that needs them is selected.
//
// The suite's structure comes from `playwright test --list` (the listing doctor-reporter.ts
// writes); serial groups, hooks and fixtures come from a scan of the test files' source.

import path from 'node:path';
import type { DoctorListing, DoctorTest } from './doctor-reporter.ts';
import type { SelectedTest, Selection } from './select.ts';

export type TestFileTraits = {
  /** Why every test in the file runs together, or empty if they don't have to. */
  wholeFile: string[];
  /** Lines of the test.describe.serial() calls in the file. */
  serialLines: number[];
};

const HOOK = /\.\s*(beforeAll|afterAll)\s*\(/;
const SERIAL_MODE = /\.describe\.configure\s*\(\s*\{[^}]*\bmode\s*:\s*['"]serial['"]/;
const SERIAL_DESCRIBE = /\.describe\.serial(?:\.only|\.skip|\.fixme)?\s*\(/g;
const WORKER_FIXTURE = /\bscope\s*:\s*['"]worker['"]/;

/** Drops comments, keeping line breaks so line numbers still match. */
export function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/**
 * What makes a test file's tests run together. `helpers` are the texts of the project files it
 * imports, directly or not, where worker fixtures are often defined.
 */
export function testFileTraits(text: string, helpers: { file: string; text: string }[] = []): TestFileTraits {
  const src = stripComments(text);
  const wholeFile: string[] = [];
  const hook = HOOK.exec(src);
  if (hook) wholeFile.push(`it has ${hook[1] === 'afterAll' ? 'an' : 'a'} ${hook[1]} hook`);
  if (SERIAL_MODE.test(src)) wholeFile.push("it sets mode: 'serial'");
  if (WORKER_FIXTURE.test(src)) wholeFile.push('it defines a worker-scoped fixture');
  const fixtures = helpers.find((h) => WORKER_FIXTURE.test(stripComments(h.text)));
  if (fixtures) wholeFile.push(`it uses ${fixtures.file}, which defines a worker-scoped fixture`);
  const serialLines = [...src.matchAll(SERIAL_DESCRIBE)].map((m) => src.slice(0, m.index).split('\n').length);
  return { wholeFile, serialLines };
}

/**
 * Grows a selection by the rules above. `cwd` is the project directory the selection's paths are
 * relative to; the listing's files are absolute. `browserBranches` says, for each changed file
 * that branches on the browser, why.
 */
export function expandSelection(
  selection: Selection,
  listing: DoctorListing,
  traitsOf: (file: string) => TestFileTraits,
  cwd: string,
  browserBranches: string[] = [],
): Selection {
  if (selection.runAll.length) return selection;
  const rel = (t: DoctorTest) => path.relative(cwd, t.file).split(path.sep).join('/');
  const byId = new Map(listing.tests.map((t) => [t.id, t]));
  const tests = new Map<string, SelectedTest>(selection.tests.map((t) => [t.id, { ...t, reasons: [...t.reasons] }]));
  const files = new Map(selection.files.map((f) => [f.file, [...f.reasons]]));
  const addTest = (t: DoctorTest, reason: string) => {
    const known = tests.get(t.id);
    if (known) {
      if (!known.reasons.includes(reason)) known.reasons.push(reason);
    } else tests.set(t.id, { id: t.id, file: rel(t), titlePath: t.titlePath, project: t.project, reasons: [reason] });
  };
  const addFile = (file: string, reason: string) => {
    const reasons = files.get(file) ?? [];
    if (!reasons.includes(reason)) reasons.push(reason);
    files.set(file, reasons);
  };
  const label = (t: { titlePath: string[] }) => t.titlePath.join(' › ');

  // Serial groups and whole files, from the tests the lookup picked.
  for (const selected of [...tests.values()]) {
    const t = byId.get(selected.id);
    if (!t) continue; // gone from the suite; the runner drops it
    const file = rel(t);
    if (files.has(file)) continue;
    const traits = traitsOf(file);
    if (traits.wholeFile.length) {
      for (const why of traits.wholeFile) addFile(file, `${label(t)} was selected, and ${why}`);
      continue;
    }
    const group = t.describeLines.find((line) => traits.serialLines.includes(line));
    if (group === undefined) continue;
    for (const other of listing.tests) {
      if (other.id !== t.id && other.project === t.project && other.file === t.file && other.describeLines.includes(group)) {
        addTest(other, `in the same serial group as ${label(t)}`);
      }
    }
  }

  // Browsers niddy can't record: the same tests there, or all of their tests.
  const projects = new Map(listing.projects.map((p) => [p.name, p]));
  const isChromium = (name: string) => (projects.get(name)?.browser ?? 'chromium') === 'chromium';
  const others = listing.tests.filter((t) => !isChromium(t.project));
  for (const selected of [...tests.values()]) {
    const t = byId.get(selected.id);
    // A whole file already runs in every project.
    if (!t || !isChromium(t.project) || files.has(rel(t))) continue;
    const key = JSON.stringify(t.titlePath);
    for (const other of others) {
      if (other.file === t.file && JSON.stringify(other.titlePath) === key) {
        addTest(other, `${label(t)} was selected in the ${t.project} project, and niddy records Chromium only`);
      }
    }
  }
  for (const why of browserBranches) for (const other of others) addTest(other, why);

  // Projects the selected tests' projects depend on, and the teardowns of those.
  const running = new Set<string>();
  for (const t of tests.values()) running.add(t.project);
  for (const t of listing.tests) if (files.has(rel(t))) running.add(t.project);
  const needed = new Map<string, string>(); // project -> why
  const visit = (name: string) => {
    for (const dep of projects.get(name)?.dependencies ?? []) {
      if (needed.has(dep) || running.has(dep)) continue;
      needed.set(dep, `the ${name} project depends on the ${dep} project`);
      const teardown = projects.get(dep)?.teardown;
      if (teardown && !needed.has(teardown) && !running.has(teardown)) needed.set(teardown, `the ${dep} project's teardown`);
      visit(dep);
    }
  };
  for (const name of [...running]) visit(name);
  for (const t of listing.tests) {
    const why = needed.get(t.project);
    if (why) addTest(t, why);
  }

  const sorted = [...tests.values()]
    .map((t) => ({ ...t, reasons: t.reasons.sort() }))
    .sort((a, b) => `${a.file} ${a.titlePath.join(' ')} ${a.project}`.localeCompare(`${b.file} ${b.titlePath.join(' ')} ${b.project}`));
  return {
    ...selection,
    tests: sorted,
    files: [...files].sort(([a], [b]) => a.localeCompare(b)).map(([file, reasons]) => ({ file, reasons: reasons.sort() })),
  };
}
