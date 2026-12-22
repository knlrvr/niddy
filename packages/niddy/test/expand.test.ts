// Unit tests for dependency expansion: what makes a test file's tests run together, and how a
// selection grows by serial groups, whole files and project dependencies.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { DoctorListing, DoctorTest } from '../src/doctor-reporter.ts';
import { expandSelection, testFileTraits, type TestFileTraits } from '../src/expand.ts';
import type { Selection } from '../src/select.ts';

describe('testFileTraits', () => {
  test('finds beforeAll and afterAll hooks, serial mode and worker fixtures', () => {
    assert.deepEqual(testFileTraits("test.beforeAll(async () => {});").wholeFile, ['it has a beforeAll hook']);
    assert.deepEqual(testFileTraits("test.afterAll(() => {});").wholeFile, ['it has an afterAll hook']);
    assert.deepEqual(testFileTraits("test.describe.configure({ retries: 1, mode: 'serial' });").wholeFile, ["it sets mode: 'serial'"]);
    assert.deepEqual(testFileTraits("const t = base.extend({ db: [async ({}, use) => use(1), { scope: 'worker' }] });").wholeFile, [
      'it defines a worker-scoped fixture',
    ]);
  });

  test('finds worker fixtures in the helpers a test file imports', () => {
    const traits = testFileTraits("import { test } from './fixtures';", [{ file: 'tests/fixtures.ts', text: "export const test = base.extend({ db: [f, { scope: 'worker' }] });" }]);
    assert.deepEqual(traits.wholeFile, ['it uses tests/fixtures.ts, which defines a worker-scoped fixture']);
  });

  test('ignores beforeEach, parallel mode, test-scoped fixtures and commented-out hooks', () => {
    const text = `test.beforeEach(() => {});
test.describe.configure({ mode: 'parallel' });
const t = base.extend({ page: [f, { scope: 'test' }] });
// test.beforeAll(() => {});
/* test.afterAll(() => {}); */`;
    assert.deepEqual(testFileTraits(text), { wholeFile: [], serialLines: [] });
  });

  test('gives the line of each serial describe', () => {
    const text = `import { test } from 'niddy/playwright';

test.describe.serial('checkout', () => {
  test('a', () => {});
});
test.describe('plain', () => {});
test.describe.serial.only('returns', () => {});
`;
    assert.deepEqual(testFileTraits(text).serialLines, [3, 7]);
  });
});

describe('expandSelection', () => {
  const cwd = path.resolve('/repo/apps/shop');
  const t = (id: string, file: string, titlePath: string[], project = 'chromium', describeLines: number[] = []): DoctorTest => ({
    id,
    project,
    file: path.join(cwd, file),
    title: titlePath.join(' › '),
    titlePath,
    describeLines,
    skipped: false,
  });
  // returns.spec.ts: a serial group at line 6 holding r1 and r2, and r3 outside it.
  // catalog.spec.ts: a beforeAll hook, tests c1 and c2.
  // auth.setup.ts: the setup project, which chromium depends on; cleanup tears it down.
  const listing: DoctorListing = {
    configFile: undefined,
    rootDir: cwd,
    globalSetup: [],
    projects: [
      { name: 'setup', browser: 'chromium', launchArgs: [], distDir: '.next', publicPath: '/_next/', outDir: '.niddy', dependencies: [], teardown: 'cleanup' },
      { name: 'cleanup', browser: 'chromium', launchArgs: [], distDir: '.next', publicPath: '/_next/', outDir: '.niddy', dependencies: [], teardown: null },
      { name: 'chromium', browser: 'chromium', launchArgs: [], distDir: '.next', publicPath: '/_next/', outDir: '.niddy', dependencies: ['setup'], teardown: null },
      { name: 'mobile', browser: 'chromium', launchArgs: [], distDir: '.next', publicPath: '/_next/', outDir: '.niddy', dependencies: [], teardown: null },
      { name: 'firefox', browser: 'firefox', launchArgs: [], distDir: '.next', publicPath: '/_next/', outDir: '.niddy', dependencies: ['setup'], teardown: null },
    ],
    tests: [
      t('r1', 'tests/returns.spec.ts', ['a return', 'requests'], 'chromium', [6]),
      t('r2', 'tests/returns.spec.ts', ['a return', 'shows status'], 'chromium', [6]),
      t('r3', 'tests/returns.spec.ts', ['unknown number']),
      t('r1-mobile', 'tests/returns.spec.ts', ['a return', 'shows status'], 'mobile', [6]),
      t('c1', 'tests/catalog.spec.ts', ['rods']),
      t('c2', 'tests/catalog.spec.ts', ['reels']),
      t('s1', 'tests/auth.setup.ts', ['sign in'], 'setup'),
      t('k1', 'tests/cleanup.teardown.ts', ['sign out'], 'cleanup'),
      t('m1', 'tests/home.spec.ts', ['home'], 'mobile'),
      t('r3-firefox', 'tests/returns.spec.ts', ['unknown number'], 'firefox'),
      t('c1-firefox', 'tests/catalog.spec.ts', ['rods'], 'firefox'),
      t('h-firefox', 'tests/home.spec.ts', ['home'], 'firefox'),
    ],
  };
  const traits: Record<string, TestFileTraits> = {
    'tests/returns.spec.ts': { wholeFile: [], serialLines: [6] },
    'tests/catalog.spec.ts': { wholeFile: ['it has a beforeAll hook'], serialLines: [] },
  };
  const traitsOf = (file: string) => traits[file] ?? { wholeFile: [], serialLines: [] };
  const picked = (tests: { id: string; file: string; titlePath: string[]; project: string }[], files: Selection['files'] = []): Selection => ({
    runAll: [],
    tests: tests.map((x) => ({ ...x, reasons: ['touched src/x.ts (modified)'] })),
    files,
    ignored: [],
    total: 12,
  });
  const from = (id: string) => {
    const x = listing.tests.find((l) => l.id === id)!;
    return { id, file: path.relative(cwd, x.file), titlePath: x.titlePath, project: x.project };
  };
  const chromiumOnly: DoctorListing = { ...listing, projects: listing.projects.filter((p) => p.browser === 'chromium'), tests: listing.tests.filter((x) => x.project !== 'firefox') };
  const reasonsOf = (s: Selection, id: string) => s.tests.find((x) => x.id === id)?.reasons;

  test('a test in a serial group brings the rest of its group in the same project, and nothing else from the file', () => {
    const s = expandSelection(picked([from('r1')]), listing, traitsOf, cwd);
    assert.deepEqual(reasonsOf(s, 'r2'), ['in the same serial group as a return › requests']);
    assert.equal(reasonsOf(s, 'r3'), undefined);
    assert.equal(reasonsOf(s, 'r1-mobile'), undefined);
  });

  test('a test in a file with a beforeAll hook runs the whole file', () => {
    const s = expandSelection(picked([from('c1')]), listing, traitsOf, cwd);
    assert.deepEqual(s.files, [{ file: 'tests/catalog.spec.ts', reasons: ['rods was selected, and it has a beforeAll hook'] }]);
  });

  test('a selected test brings the setup project its project depends on, and that project’s teardown', () => {
    const s = expandSelection(picked([from('r3')]), listing, traitsOf, cwd);
    assert.deepEqual(reasonsOf(s, 's1'), ['the chromium project depends on the setup project']);
    assert.deepEqual(reasonsOf(s, 'k1'), ["the setup project's teardown"]);
  });

  test('a whole test file brings the setup project too; a project with no dependencies brings none', () => {
    assert.ok(reasonsOf(expandSelection(picked([], [{ file: 'tests/catalog.spec.ts', reasons: ['the test file changed'] }]), listing, traitsOf, cwd), 's1'));
    assert.deepEqual(expandSelection(picked([from('m1')]), chromiumOnly, traitsOf, cwd).tests.map((x) => x.id), ['m1']);
  });

  test('a selection that already runs everything, or that selects nothing, is left alone', () => {
    const all: Selection = { ...picked([from('r1')]), runAll: [{ rule: 'dependencies', reason: 'package.json (modified)' }] };
    assert.equal(expandSelection(all, listing, traitsOf, cwd), all);
    assert.deepEqual(expandSelection(picked([]), listing, traitsOf, cwd).tests, []);
  });

  test('a test selected in Chromium is selected in the Firefox project too, and Firefox brings its setup project', () => {
    const s = expandSelection(picked([from('r3')]), listing, traitsOf, cwd);
    assert.deepEqual(reasonsOf(s, 'r3-firefox'), ['unknown number was selected in the chromium project, and niddy records Chromium only']);
    assert.equal(reasonsOf(s, 'c1-firefox'), undefined);
    assert.deepEqual(reasonsOf(expandSelection(picked([from('m1')]), listing, traitsOf, cwd), 'h-firefox'), [
      'home was selected in the mobile project, and niddy records Chromium only',
    ]);
    // Firefox depends on setup too, so a Firefox test alone brings it.
    const firefoxOnly = expandSelection(picked([from('r3-firefox')]), listing, traitsOf, cwd);
    assert.deepEqual(reasonsOf(firefoxOnly, 's1'), ['the firefox project depends on the setup project']);
    assert.equal(reasonsOf(firefoxOnly, 'r3'), undefined);
  });

  test('a whole test file already runs in every browser, so its tests are not added one by one', () => {
    const s = expandSelection(picked([from('c1')]), listing, traitsOf, cwd);
    assert.equal(reasonsOf(s, 'c1-firefox'), undefined);
    assert.deepEqual(s.files.map((f) => f.file), ['tests/catalog.spec.ts']);
  });

  test('a changed file that branches on the browser runs every test in the non-Chromium projects', () => {
    const why = 'src/lib/ua.ts (modified) branches on the browser: it reads navigator.userAgent';
    const s = expandSelection(picked([from('m1')]), listing, traitsOf, cwd, [why]);
    assert.deepEqual(reasonsOf(s, 'r3-firefox'), [why]);
    assert.deepEqual(reasonsOf(s, 'c1-firefox'), [why]);
    assert.deepEqual(reasonsOf(s, 'h-firefox'), ['home was selected in the mobile project, and niddy records Chromium only', why]);
    assert.equal(reasonsOf(s, 'r3'), undefined);
    // With no non-Chromium project, it adds nothing.
    assert.deepEqual(expandSelection(picked([from('m1')]), chromiumOnly, traitsOf, cwd, [why]).tests.map((x) => x.id), ['m1']);
  });

  test('a test the listing no longer has is kept as the lookup found it, without expansion', () => {
    const gone = { id: 'gone', file: 'tests/returns.spec.ts', titlePath: ['removed'], project: 'chromium' };
    const s = expandSelection(picked([gone]), listing, traitsOf, cwd);
    assert.deepEqual(reasonsOf(s, 'gone'), ['touched src/x.ts (modified)']);
    assert.equal(reasonsOf(s, 'r2'), undefined);
  });
});
