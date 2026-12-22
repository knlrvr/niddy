// Unit tests for what Explain hands the rest of niddy: repro history and the files clusters point at.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CoverageMap, MapTest } from '../src/coverage-map.ts';
import { clusterFiles, reproHistory, reproducedFlaky } from '../src/flake/history.ts';
import { manifestPath, writeManifest, type FlakeManifest } from '../src/flake/repro.ts';

const mapTest = (touched: string[]): MapTest => ({ file: 'tests/a.spec.ts', titlePath: ['t'], project: 'chromium', tags: [], touched, incomplete: false, status: 'passed', durationMs: 1, attempts: 1 });

function coverage(tests: Record<string, string[]>): CoverageMap {
  const files: Record<string, string[]> = {};
  for (const [id, touched] of Object.entries(tests)) for (const f of touched) (files[f] ??= []).push(id);
  return { schema: 3, meta: {} as CoverageMap['meta'], tests: Object.fromEntries(Object.entries(tests).map(([id, t]) => [id, mapTest(t)])), files } as CoverageMap;
}

const cluster = (...ids: string[]) => ({ tests: ids.map((id) => ({ id, title: id, failureRate: 0.5, confidence: 'strong' as const })) });

describe('clusterFiles', () => {
  const map = coverage({
    pay: ['src/layout.tsx', 'src/session.ts', 'src/pay.tsx'],
    refund: ['src/layout.tsx', 'src/session.ts', 'src/refund.tsx'],
    browse: ['src/layout.tsx', 'src/list.tsx'],
    login: ['src/layout.tsx', 'src/session.ts', 'src/login.tsx'],
  });

  test('files every cluster test touched and no stable test did', () => {
    assert.deepEqual(clusterFiles(cluster('pay', 'refund'), map, new Set(['pay', 'refund'])), []);
    // login is stable and touches the session too; once it's known flaky, the session is the cluster's.
    assert.deepEqual(clusterFiles(cluster('pay', 'refund'), map, new Set(['pay', 'refund', 'login'])), ['src/session.ts']);
    assert.deepEqual(clusterFiles(cluster('pay'), map, new Set(['pay'])), ['src/pay.tsx']);
  });

  test('tests the map lacks are left out, and with none there is nothing to point at', () => {
    assert.deepEqual(clusterFiles(cluster('pay', 'gone'), map, new Set()), ['src/pay.tsx']);
    assert.deepEqual(clusterFiles(cluster('gone'), map, new Set()), []);
  });
});

describe('reproHistory', () => {
  test('sums every batch of every setting, by test ID', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-history-'));
    try {
      const manifest = (id: string, counts: [number, number][]): FlakeManifest => ({
        schema: 1,
        test: { id, file: 'tests/a.spec.ts', titlePath: [id], project: 'chromium' },
        executions: counts.map(([passed, failed], i) => ({ run: `flake-${id}-${i}`, stress: null, startedAt: 0, passed, failed })),
      }) as FlakeManifest;
      writeManifest(manifestPath(dir, 'pay'), manifest('pay', [[6, 4], [5, 5]]));
      writeManifest(manifestPath(dir, 'browse'), manifest('browse', [[10, 0]]));
      const h = reproHistory(dir);
      assert.deepEqual(h.get('pay'), { passed: 11, failed: 9 });
      assert.equal(reproducedFlaky(h.get('pay')), true);
      assert.equal(reproducedFlaky(h.get('browse')), false);
      assert.equal(reproducedFlaky(h.get('nothing')), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
