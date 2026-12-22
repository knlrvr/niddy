// Unit tests for the core lookup, on a hand-written map of a small shop:
//
//   tests/cart.spec.ts      adds, total     touch src/cart.ts, src/money.ts
//   tests/checkout.spec.ts  pays            touches src/checkout.ts, src/money.ts
//   tests/home.spec.ts      loads           touches src/home.ts
//   tests/search.spec.ts    finds           touches src/search.ts, incomplete
//   tests/smoke.spec.ts     boots @smoke    touches src/home.ts (only in `tagged`)

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChangedFile } from '../src/changed-files.ts';
import { buildMap, type RunRecord } from '../src/coverage-map.ts';
import { formatSelection, selectTests } from '../src/select.ts';

const rec = (id: string, file: string, touched: string[], incomplete = false, tags: string[] = []): RunRecord => ({
  schema: 5,
  test: { id, file, titlePath: [id], project: 'chromium', tags },
  attempt: { retry: 0, status: 'passed', durationMs: 1 },
  incomplete,
  touched,
});
const map = buildMap(
  [
    rec('adds', 'tests/cart.spec.ts', ['src/cart.ts', 'src/money.ts']),
    rec('total', 'tests/cart.spec.ts', ['src/cart.ts', 'src/money.ts']),
    rec('pays', 'tests/checkout.spec.ts', ['src/checkout.ts', 'src/money.ts']),
    rec('loads', 'tests/home.spec.ts', ['src/home.ts']),
  ],
  { commit: 'c', dirty: false, repository: null, run: 'snapshot', collectorVersion: '0', lockfile: null, build: null },
);
const tagged = buildMap([...Object.entries(map.tests).map(([id, t]) => rec(id, t.file, t.touched)), rec('boots', 'tests/smoke.spec.ts', ['src/home.ts'], false, ['@smoke'])], map.meta);
const withIncomplete = buildMap([...Object.entries(map.tests).map(([id, t]) => rec(id, t.file, t.touched)), rec('finds', 'tests/search.spec.ts', ['src/search.ts'], true)], map.meta);

const change = (status: ChangedFile['status'], p: string, oldPath?: string): ChangedFile => ({ status, path: p, repoPath: p, ...(oldPath ? { oldPath, oldRepoPath: oldPath } : {}) });
const ids = (s: ReturnType<typeof selectTests>) => s.tests.map((t) => t.id);

describe('selectTests', () => {
  test('a changed source file selects every test that touched it, and only those', () => {
    const s = selectTests(map, [change('modified', 'src/money.ts')]);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(ids(s), ['adds', 'total', 'pays']);
    assert.deepEqual(s.tests[0].reasons, ['touched src/money.ts (modified)']);
    assert.equal(s.total, 4);
  });

  test('a test picked by two changes gives both reasons', () => {
    const s = selectTests(map, [change('modified', 'src/cart.ts'), change('modified', 'src/money.ts')]);
    assert.deepEqual(ids(s), ['adds', 'total', 'pays']);
    assert.deepEqual(s.tests.find((t) => t.id === 'adds')!.reasons, ['touched src/cart.ts (modified)', 'touched src/money.ts (modified)']);
  });

  test('a deleted file selects every test that touched it in the base branch map', () => {
    const s = selectTests(map, [change('deleted', 'src/home.ts')]);
    assert.deepEqual(ids(s), ['loads']);
    assert.deepEqual(s.tests[0].reasons, ['touched src/home.ts, which this pull request deletes']);
  });

  test('a renamed file is looked up under its old path', () => {
    const s = selectTests(map, [change('renamed', 'src/payments.ts', 'src/checkout.ts')]);
    assert.deepEqual(ids(s), ['pays']);
    assert.deepEqual(s.tests[0].reasons, ['touched src/checkout.ts (renamed to src/payments.ts)']);
  });

  test('a changed test file runs whole; a new one too; a deleted one runs nothing', () => {
    const s = selectTests(map, [change('modified', 'tests/home.spec.ts'), change('added', 'tests/wishlist.spec.ts'), change('deleted', 'tests/checkout.spec.ts')]);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(s.files, [
      { file: 'tests/home.spec.ts', reasons: ['the test file changed'] },
      { file: 'tests/wishlist.spec.ts', reasons: ['a new test file'] },
    ]);
    assert.deepEqual(ids(s), []);
  });

  test("a deleted test file's tests aren't selected, even by a source change", () => {
    const s = selectTests(map, [change('modified', 'src/money.ts'), change('deleted', 'tests/checkout.spec.ts')]);
    assert.deepEqual(ids(s), ['adds', 'total']);
  });

  test('a renamed test file runs whole under its new path, and its tests are found there', () => {
    const s = selectTests(map, [change('renamed', 'tests/basket.spec.ts', 'tests/cart.spec.ts'), change('modified', 'src/cart.ts')]);
    assert.deepEqual(s.files, [{ file: 'tests/basket.spec.ts', reasons: ['renamed from tests/cart.spec.ts'] }]);
    assert.deepEqual(s.tests.map((t) => t.file), ['tests/basket.spec.ts', 'tests/basket.spec.ts']);
  });

  test("a file the map doesn't know runs everything, with the reason, Markdown in the project included", () => {
    const s = selectTests(map, [change('modified', 'src/money.ts'), change('added', 'src/coupon.ts'), change('modified', 'content/faq.md')]);
    assert.deepEqual(s.runAll, [
      { rule: 'not-in-map', reason: "src/coupon.ts (added) isn't in the map, so niddy can't tell which tests it affects" },
      { rule: 'not-in-map', reason: "content/faq.md (modified) isn't in the map, so niddy can't tell which tests it affects" },
    ]);
    assert.match(formatSelection(s, [], 'test'), /Run all 4 tests:\n {2}- src\/coupon\.ts \(added\) isn't in the map, so niddy can't tell which tests it affects \[not-in-map\]/);
  });

  test('docs add nothing: READMEs, docs/, and Markdown outside the project', () => {
    const changes = [change('modified', 'README.md'), change('added', 'docs/setup.md'), { ...change('modified', '../../packages/ui/guide.md'), repoPath: 'packages/ui/guide.md' }];
    const s = selectTests(withIncomplete, changes);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(ids(s), [], 'not even the incomplete test: docs never change what a test does');
    assert.deepEqual(s.ignored, [
      { file: 'README.md', reason: 'docs' },
      { file: 'docs/setup.md', reason: 'docs' },
      { file: '../../packages/ui/guide.md', reason: 'Markdown outside the project' },
    ]);
    assert.match(formatSelection(s, changes, 'test'), /README\.md \(modified\): docs, adds no tests/);
  });

  test('docs globs come from the config, match paths from the repo root, and a file in the map is source whatever its name', () => {
    const changes = [{ ...change('modified', 'handbook/intro.txt'), repoPath: 'apps/shop/handbook/intro.txt' }];
    assert.equal(selectTests(map, changes).runAll.length, 1);
    assert.deepEqual(selectTests(map, changes, { alwaysRunTags: [], docs: ['apps/shop/handbook/**'], runEverything: [] }).ignored, [{ file: 'handbook/intro.txt', reason: 'docs' }]);
    assert.deepEqual(ids(selectTests(map, [change('modified', 'src/home.ts')], { alwaysRunTags: [], docs: ['src/**'], runEverything: [] })), ['loads']);
  });

  test('a renamed file counts as docs only if both its names are', () => {
    assert.equal(selectTests(map, [change('renamed', 'docs/cart.md', 'src/content/cart.md')]).runAll.length, 1);
    assert.equal(selectTests(map, [change('renamed', 'docs/cart.md', 'docs/basket.md')]).runAll.length, 0);
  });

  test('tests with an always-run tag run in every selection, docs-only and none included', () => {
    const s = selectTests(tagged, [change('modified', 'src/money.ts')]);
    assert.deepEqual(ids(s), ['adds', 'total', 'pays', 'boots']);
    assert.deepEqual(s.tests.find((t) => t.id === 'boots')!.reasons, ['tagged @smoke, which always runs']);
    assert.deepEqual(ids(selectTests(tagged, [change('modified', 'README.md')])), ['boots']);
    assert.deepEqual(ids(selectTests(tagged, [])), ['boots']);
    assert.deepEqual(ids(selectTests(tagged, [], { alwaysRunTags: ['@critical'], docs: [], runEverything: [] })), []);
  });

  test('a map from before tags were recorded finds the tag in the title', () => {
    const old = buildMap([{ ...rec('home @smoke', 'tests/home.spec.ts', ['src/home.ts']), schema: 4, test: { id: 'old', file: 'tests/home.spec.ts', titlePath: ['home @smoke'], project: 'chromium' } }], map.meta);
    assert.equal(old.tests.old.tags, null);
    assert.deepEqual(ids(selectTests(old, [])), ['old']);
  });

  test('a test with an incomplete recording runs whenever anything changed', () => {
    assert.deepEqual(ids(selectTests(withIncomplete, [change('modified', 'src/home.ts')])), ['loads', 'finds']);
    assert.deepEqual(selectTests(withIncomplete, [change('modified', 'src/home.ts')]).tests[1].reasons, [
      'its recording was incomplete, so the map may not list everything it touched',
    ]);
    assert.deepEqual(ids(selectTests(withIncomplete, [])), []);
  });

  test('the readable list groups tests by file, each with its reasons', () => {
    const changes = [change('modified', 'src/checkout.ts'), change('added', 'tests/wishlist.spec.ts')];
    const text = formatSelection(selectTests(map, changes), changes, 'against main');
    assert.equal(
      text,
      [
        'niddy select: against main',
        '',
        '2 changed file(s):',
        '  src/checkout.ts (modified)',
        '  tests/wishlist.spec.ts (added)',
        '',
        '1 of 4 tests selected, plus 1 whole test file(s).',
        '',
        'tests/wishlist.spec.ts (whole file)',
        '    a new test file',
        '',
        'tests/checkout.spec.ts',
        '  pays [chromium]',
        '      touched src/checkout.ts (modified)',
        '',
      ].join('\n'),
    );
  });
});

describe('a file the map knows that server code also imports', () => {
  // src/money.ts is in the map (the cart's client components ran it), and app/page.tsx, a server
  // component the map doesn't know, imports it too: the home page renders prices on the server.
  const graph: Record<string, string[]> = {
    'src/money.ts': ['src/cart.tsx', 'src/format.ts'],
    'src/format.ts': ['src/app/page.tsx'],
    'src/cart.tsx': ['src/app/cart/page.tsx'],
    'src/checkout.ts': ['src/checkout-form.tsx'],
  };
  const texts: Record<string, string> = {
    'src/cart.tsx': "'use client';\nexport function Cart() {}",
    'src/checkout-form.tsx': "'use client';\nexport function CheckoutForm() {}",
  };
  const options = { importersOf: (p: string) => graph[p] ?? [], read: (p: string) => texts[p] ?? '' };

  test('runs everything, naming the server component and the chain to it', () => {
    const s = selectTests(map, [change('modified', 'src/money.ts')], undefined, options);
    assert.deepEqual(s.runAll, [
      {
        rule: 'server-code',
        reason:
          "src/money.ts (modified) is in the map, but it's also imported through src/format.ts by src/app/page.tsx: an app router file the map doesn't know is a server component, which runs on the server where niddy can't see it",
      },
    ]);
  });

  test("stops at 'use client' modules, which run in the browser too", () => {
    const s = selectTests(map, [change('modified', 'src/checkout.ts')], undefined, options);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(ids(s), ['pays']);
    // The cart's client component is imported by a server page, but it's hydrated in the browser.
    const clientOnly = { ...options, importersOf: (p: string) => (p === 'src/money.ts' ? ['src/cart.tsx'] : (graph[p] ?? [])) };
    assert.deepEqual(selectTests(map, [change('modified', 'src/money.ts')], undefined, clientOnly).runAll, []);
  });

  test("a changed 'use client' module is not followed, even into a server page", () => {
    const m = buildMap([rec('shows', 'tests/cart.spec.ts', ['src/cart.tsx'])], map.meta);
    const s = selectTests(m, [change('modified', 'src/cart.tsx')], undefined, options);
    assert.deepEqual(s.runAll, []);
    assert.deepEqual(ids(s), ['shows']);
  });

  test('a route handler importing it counts as server code too', () => {
    const viaRoute = { ...options, importersOf: (p: string) => (p === 'src/checkout.ts' ? ['src/app/api/pay/route.ts'] : []) };
    const s = selectTests(map, [change('modified', 'src/checkout.ts')], undefined, viaRoute);
    assert.deepEqual(s.runAll.map((r) => r.rule), ['server-code']);
    assert.match(s.runAll[0].reason, /imported by src\/app\/api\/pay\/route\.ts/);
  });
});
