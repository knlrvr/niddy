// Unit tests for running a selection: the test-list file, and the check of the run's records
// against the map.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { MapMeta, RunRecord } from '../src/coverage-map.ts';
import { afterRunMismatches, testList } from '../src/run.ts';
import type { Selection } from '../src/select.ts';

const cwd = path.resolve('/repo/apps/shop');
const rootDir = path.join(cwd, 'tests');

const selection = (tests: { file: string; titlePath: string[]; project: string }[], files: string[] = []): Selection => ({
  runAll: [],
  tests: tests.map((t, i) => ({ id: `t${i}`, reasons: ['touched src/x.ts (modified)'], ...t })),
  files: files.map((file) => ({ file, reasons: ['the test file changed'] })),
  ignored: [],
  total: 10,
});

describe('testList', () => {
  test('names each test by project, file from the rootDir, and title path', () => {
    assert.deepEqual(
      testList(
        selection([
          { file: 'tests/cart.spec.ts', titlePath: ['the cart', 'adds a reel'], project: 'chromium' },
          { file: 'tests/auth.setup.ts', titlePath: ['sign in'], project: 'setup' },
          { file: 'tests/home.spec.ts', titlePath: ['home'], project: '' },
        ]),
        rootDir,
        cwd,
      ),
      ['[chromium] › cart.spec.ts › the cart › adds a reel', '[setup] › auth.setup.ts › sign in', 'home.spec.ts › home'],
    );
  });

  test('a whole file is its path alone, and its tests are not listed again', () => {
    const s = selection([{ file: 'tests/catalog.spec.ts', titlePath: ['rods'], project: 'chromium' }], ['tests/catalog.spec.ts']);
    assert.deepEqual(testList(s, rootDir, cwd), ['catalog.spec.ts']);
  });

  test("a title Playwright can't read back from a line runs its whole file in its project", () => {
    const s = selection([
      { file: 'tests/a.spec.ts', titlePath: ['price › with tax'], project: 'chromium' },
      { file: 'tests/b.spec.ts', titlePath: [' padded '], project: 'chromium' },
      { file: 'tests/c.spec.ts', titlePath: ['two\nlines'], project: '' },
    ]);
    assert.deepEqual(testList(s, rootDir, cwd), ['[chromium] › a.spec.ts', '[chromium] › b.spec.ts', 'c.spec.ts']);
  });

  test('a test outside the rootDir is named relative to it', () => {
    assert.deepEqual(testList(selection([{ file: 'e2e/x.spec.ts', titlePath: ['x'], project: '' }]), rootDir, cwd), ['../e2e/x.spec.ts › x']);
  });
});

describe('afterRunMismatches', () => {
  const meta = { browserVersion: '140.0.7339.16', sourceMapIdentity: ['named turbopack://[project]'] } as MapMeta;
  const record = (browser: string | null, sourceMaps: string[] | undefined, id = 'a'): RunRecord =>
    ({
      schema: 5,
      run: 'snapshot',
      mode: 'snapshot',
      test: { id, file: 'tests/a.spec.ts', title: id, titlePath: [id], project: 'chromium', tags: [] },
      attempt: { retry: 0, repeatEachIndex: 0, status: 'passed', durationMs: 1, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [] },
      incomplete: false,
      executed: [],
      evaluated: [],
      touched: [],
      unmappedScripts: [],
      errors: [],
      env: { playwright: '1.66.1', browser },
      sourceMaps,
    }) as unknown as RunRecord;

  test('no records, or records that match, find nothing', () => {
    assert.deepEqual(afterRunMismatches(meta, []), []);
    assert.deepEqual(afterRunMismatches(meta, [record('140.0.7339.16', ['named turbopack://[project]']), record('140.0.7339.16', [], 'b')]), []);
  });

  test('another browser, or source maps written another way, are named', () => {
    assert.deepEqual(
      afterRunMismatches(meta, [record('141.0.7390.0', ['inline file://'])]).map((m) => m.rule),
      ['map-browser', 'map-source-maps'],
    );
    assert.match(afterRunMismatches(meta, [record('141.0.7390.0', [])])[0].reason, /ran on browser 140\.0\.7339\.16, and these tests ran on 141\.0\.7390\.0/);
  });

  test('records that disagree on the browser, or say nothing of source maps, never match', () => {
    assert.deepEqual(afterRunMismatches(meta, [record('140.0.7339.16', []), record('141.0.7390.0', [], 'b')]).map((m) => m.rule), ['map-browser']);
    assert.deepEqual(afterRunMismatches(meta, [record('140.0.7339.16', undefined)]).map((m) => m.rule), ['map-source-maps']);
  });
});
