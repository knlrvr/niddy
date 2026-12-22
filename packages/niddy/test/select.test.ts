// Unit tests for the core lookup, on a hand-written map of a small shop:
//
//   tests/cart.spec.ts      adds, total     touch src/cart.ts, src/money.ts
//   tests/checkout.spec.ts  pays            touches src/checkout.ts, src/money.ts
//   tests/home.spec.ts      loads           touches src/home.ts
//   tests/search.spec.ts    finds           touches src/search.ts, incomplete

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChangedFile } from '../src/changed-files.ts';
import { buildMap, type RunRecord } from '../src/coverage-map.ts';
import { formatSelection, selectTests } from '../src/select.ts';

const rec = (id: string, file: string, touched: string[], incomplete = false): RunRecord => ({
  schema: 4,
  test: { id, file, titlePath: [id], project: 'chromium' },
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

  test("a file the map doesn't know runs everything, with the reason", () => {
    const s = selectTests(map, [change('modified', 'src/money.ts'), change('added', 'src/coupon.ts'), change('modified', 'README.md')]);
    assert.deepEqual(s.runAll, [
      "src/coupon.ts (added) isn't in the map, so niddy can't tell which tests it affects",
      "README.md (modified) isn't in the map, so niddy can't tell which tests it affects",
    ]);
    assert.match(formatSelection(s, [], 'test'), /Run all 4 tests:\n {2}- src\/coupon\.ts \(added\) isn't in the map/);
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
