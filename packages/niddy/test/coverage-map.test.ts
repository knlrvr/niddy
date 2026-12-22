// Unit tests for building, writing and reading a map, on hand-written records.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { MAP_SCHEMA, buildMap, readMap, repositoryName, writeMap, type RunRecord } from '../src/coverage-map.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-map-'));
  dirs.push(d);
  return d;
};

function rec(id: string, retry: number, status: string, touched: string[], extra: Partial<RunRecord> = {}): RunRecord {
  return {
    schema: 5,
    test: { id, file: 'tests/cart.spec.ts', titlePath: [id], project: 'chromium', tags: ['@cart'] },
    attempt: { retry, status, durationMs: 100 + retry },
    incomplete: false,
    touched,
    env: { playwright: '1.66.1', browser: '161.0.8219.4' },
    sourceMaps: ['beside relative'],
    ...extra,
  };
}

const meta = {
  commit: 'abc123',
  dirty: false,
  repository: 'github.com/owner/repo',
  run: 'snapshot',
  collectorVersion: '0.0.0',
  lockfile: { path: 'package-lock.json', hash: 'abc' },
  build: { fingerprint: 'def', inputs: { 'bundler:vite': '7.0.0' } },
};

describe('buildMap', () => {
  test("merges a test's attempts: files from any attempt, incomplete if any was, status and duration from the latest", () => {
    const map = buildMap(
      [
        rec('flaky', 1, 'passed', ['src/cart.ts']),
        rec('flaky', 0, 'failed', ['src/cart.ts', 'src/price.ts'], { incomplete: true }),
        rec('steady', 0, 'passed', ['src/cart.ts']),
      ],
      meta,
    );
    assert.deepEqual(map.tests.flaky, {
      file: 'tests/cart.spec.ts',
      titlePath: ['flaky'],
      project: 'chromium',
      tags: ['@cart'],
      touched: ['src/cart.ts', 'src/price.ts'],
      incomplete: true,
      status: 'passed',
      durationMs: 101,
      attempts: 2,
    });
    assert.deepEqual(map.files, { 'src/cart.ts': ['flaky', 'steady'], 'src/price.ts': ['flaky'] });
  });

  test('keeps a test that touched nothing, so selection knows it was recorded', () => {
    const map = buildMap([rec('empty', 0, 'passed', [])], meta);
    assert.deepEqual(map.tests.empty.touched, []);
    assert.deepEqual(map.files, {});
  });

  test('takes the versions from the records, and lists every one when they differ', () => {
    const same = buildMap([rec('a', 0, 'passed', []), rec('b', 0, 'passed', [])], meta);
    assert.equal(same.meta.playwrightVersion, '1.66.1');
    assert.equal(same.meta.browserVersion, '161.0.8219.4');
    const mixed = buildMap([rec('a', 0, 'passed', []), rec('b', 0, 'passed', [], { env: { playwright: '1.66.1', browser: '162.0.1' } })], meta);
    assert.equal(mixed.meta.browserVersion, '161.0.8219.4, 162.0.1');
    const old = buildMap([rec('a', 0, 'passed', [], { schema: 2, env: undefined })], meta);
    assert.equal(old.meta.playwrightVersion, null);
  });

  test("gathers the run's source-map kinds, and says it can't tell when a record is too old to say", () => {
    const map = buildMap([rec('a', 0, 'passed', []), rec('b', 0, 'passed', [], { sourceMaps: ['named turbopack://[project]', 'beside relative'] })], meta);
    assert.deepEqual(map.meta.sourceMapIdentity, ['beside relative', 'named turbopack://[project]']);
    const mixed = buildMap([rec('a', 0, 'passed', []), rec('b', 0, 'passed', [], { schema: 3, sourceMaps: undefined })], meta);
    assert.equal(mixed.meta.sourceMapIdentity, null);
  });
});

describe('writing and reading a map', () => {
  test('round-trips', () => {
    const file = path.join(tmp(), 'maps', 'abc123.json.gz');
    const map = buildMap([rec('flaky', 0, 'failed', ['src/a.ts']), rec('steady', 0, 'passed', ['src/a.ts', 'src/b.ts'])], meta);
    writeMap(file, map);
    assert.deepEqual(readMap(file), map);
    assert.equal(map.schema, MAP_SCHEMA);
  });

  test('refuses another schema', () => {
    const file = path.join(tmp(), 'map.json.gz');
    writeMap(file, { ...buildMap([], meta), schema: 99 as typeof MAP_SCHEMA });
    assert.throws(() => readMap(file), /schema 99/);
  });

  test("refuses a map whose file index doesn't match its tests", () => {
    const file = path.join(tmp(), 'map.json.gz');
    const map = buildMap([rec('a', 0, 'passed', ['src/a.ts'])], meta);
    fs.writeFileSync(file, zlib.gzipSync(JSON.stringify({ ...map, files: {} })));
    assert.throws(() => readMap(file), /damaged/);
  });
});

describe('repositoryName', () => {
  test('drops credentials and the .git suffix', () => {
    assert.equal(repositoryName('https://user:token@github.com/owner/repo.git'), 'github.com/owner/repo');
    assert.equal(repositoryName('git@github.com:owner/repo.git'), 'github.com/owner/repo');
    assert.equal(repositoryName('ssh://git@gitlab.example.com:2222/group/sub/repo'), 'gitlab.example.com:2222/group/sub/repo');
  });
});
