// Unit tests for `niddy flake repro`'s planning: which test a query names, how batches add up
// per stress setting, and when to stop. The coverage lab's repro check runs it for real.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DoctorTest } from '../src/doctor-reporter.ts';
import { batchRunName, countOutcomes, findTests, manifestPath, nextBatch, readManifest, totals, writeManifest, type Execution } from '../src/flake/repro.ts';
import { checkStress, stressFromEnv, stressKey } from '../src/stress.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const listed = (id: string, titlePath: string[], project = 'chromium', skipped = false): DoctorTest => ({
  id,
  project,
  file: '/repo/tests/shop.spec.ts',
  title: titlePath.join(' › '),
  titlePath,
  describeLines: [],
  skipped,
});

describe('findTests', () => {
  const tests = [
    listed('a1', ['checkout', 'pays by card']),
    listed('a2', ['checkout', 'pays by card'], 'firefox'),
    listed('b1', ['checkout', 'pays by gift card']),
    listed('c1', ['cart', 'is empty'], 'chromium', true),
  ];

  test('an ID names one test', () => assert.deepEqual(findTests(tests, 'b1').map((t) => t.id), ['b1']));
  test('a full or own title beats a partial one', () => {
    assert.deepEqual(findTests(tests, 'pays by card').map((t) => t.id), ['a1', 'a2']);
    assert.deepEqual(findTests(tests, 'checkout › pays by card', 'firefox').map((t) => t.id), ['a2']);
  });
  test('part of a title names every test containing it', () => assert.deepEqual(findTests(tests, 'gift').map((t) => t.id), ['b1']));
  test('skipped tests are left out', () => assert.deepEqual(findTests(tests, 'is empty'), []));
});

const run = (stress: Execution['stress'], passed: number, failed: number): Execution => ({ run: 'r', stress, startedAt: 0, passed, failed });

describe('totals and nextBatch', () => {
  test('only batches under the same stress count, whatever the key order', () => {
    const executions = [run(null, 4, 1), run({ cpu: 4 }, 2, 8), run({}, 3, 0), run({ latency: 100, cpu: 4 }, 1, 1)];
    assert.deepEqual(totals(executions, null), { passed: 7, failed: 1, attempts: 8, executions: 2 });
    assert.deepEqual(totals(executions, { cpu: 4, latency: 100 }), { passed: 1, failed: 1, attempts: 2, executions: 1 });
  });

  test('batches that ran the whole file count apart from those that ran the test alone', () => {
    const executions = [run(null, 5, 0), { ...run(null, 2, 3), scope: 'file' as const }];
    assert.deepEqual(totals(executions, null), { passed: 5, failed: 0, attempts: 5, executions: 1 });
    assert.deepEqual(totals(executions, null, 'file'), { passed: 2, failed: 3, attempts: 5, executions: 1 });
    assert.match(batchRunName('t', null, 1, 'file'), /^flake-t-none-whole-file-/);
  });

  test('batches until 10 runs on each side, never past the maximum', () => {
    const limits = { min: 10, max: 100, batch: 10 };
    assert.equal(nextBatch({ passed: 0, failed: 0 }, limits), 10);
    assert.equal(nextBatch({ passed: 30, failed: 9 }, limits), 10);
    assert.equal(nextBatch({ passed: 10, failed: 10 }, limits), 0);
    assert.equal(nextBatch({ passed: 92, failed: 3 }, limits), 5);
    assert.equal(nextBatch({ passed: 97, failed: 3 }, limits), 0);
  });
});

describe('countOutcomes', () => {
  const t = { file: 'tests/a.spec.ts', titlePath: ['cart', 'adds'], project: 'chromium' };
  test("counts the test's own attempts, failures and timeouts as failed, skips as neither", () => {
    const records = [
      { test: t, attempt: { status: 'passed' } },
      { test: t, attempt: { status: 'failed' } },
      { test: t, attempt: { status: 'timedOut' } },
      { test: t, attempt: { status: 'skipped' } },
      { test: { ...t, titlePath: ['setup'] }, attempt: { status: 'passed' } },
      { test: { ...t, project: 'firefox' }, attempt: { status: 'failed' } },
    ];
    assert.deepEqual(countOutcomes(records, t), { passed: 1, failed: 2 });
  });

  test('a repeat is the same test, though Playwright gives it another ID', () => {
    const records = [0, 1, 2].map((i) => ({ test: { ...t, id: `abc-${i}` }, attempt: { status: 'passed' } }));
    assert.deepEqual(countOutcomes(records, t), { passed: 3, failed: 0 });
  });
});

describe('the manifest', () => {
  test('round-trips, and refuses another schema', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-repro-'));
    dirs.push(dir);
    const file = manifestPath(dir, 'abc');
    assert.equal(readManifest(file), null);
    const manifest = { schema: 1, test: { id: 'abc', file: 'tests/a.spec.ts', titlePath: ['a'], project: '' }, executions: [run({ cpu: 2 }, 1, 2)] };
    writeManifest(file, manifest);
    assert.deepEqual(readManifest(file), manifest);
    fs.writeFileSync(file, JSON.stringify({ ...manifest, schema: 99 }));
    assert.throws(() => readManifest(file), /schema 99/);
  });

  test('every batch gets a run folder of its own', () => {
    assert.equal(batchRunName('0123456789abcdef', { cpu: 4 }, 1_000_000), 'flake-0123456789ab-cpu4-lfls');
    assert.notEqual(batchRunName('t', null, 1), batchRunName('t', null, 2));
  });
});

describe('stress', () => {
  test('keys name the settings in a fixed order', () => {
    assert.equal(stressKey(null), 'none');
    assert.equal(stressKey({}), 'none');
    assert.equal(stressKey({ workers: 4, cpu: 4, latency: 200 }), 'cpu4-latency200-workers4');
  });

  test('refuses settings that make no sense', () => {
    assert.throws(() => checkStress({ cpu: 0.5 }), /slowdown/);
    assert.throws(() => checkStress({ latency: -1 }), /above 0/);
    assert.throws(() => checkStress({ workers: 2.5 }), /whole number/);
    assert.deepEqual(checkStress({ cpu: 4, latency: undefined }), { cpu: 4 });
  });

  test('reads NIDDY_STRESS, and an empty setting is none', () => {
    assert.deepEqual(stressFromEnv({ NIDDY_STRESS: '{"cpu":4}' }), { cpu: 4 });
    assert.equal(stressFromEnv({ NIDDY_STRESS: '{}' }), null);
    assert.equal(stressFromEnv({}), null);
  });
});
