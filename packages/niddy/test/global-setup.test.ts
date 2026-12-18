import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import niddyGlobalSetup, { clearRunRecords, runNameFromEnv } from '../src/global-setup.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-setup-'));
  dirs.push(dir);
  return dir;
}

/** Writes a record whose attempt ran in `shard` (null: not sharded). */
function writeRecord(dir: string, name: string, shard: { index: number; total: number } | null) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ schema: 2, attempt: { retry: 0, shard } }));
}

const left = (dir: string) => fs.readdirSync(dir).sort();

describe('clearRunRecords', () => {
  test('an unsharded run removes every record an earlier run left, and nothing else', () => {
    const runDir = path.join(tempDir(), 'runs', 'snapshot');
    writeRecord(runDir, 'old-r0.json', null);
    writeRecord(runDir, 'old-r1.json', null);
    writeRecord(runDir, 'from-shard.json', { index: 1, total: 2 });
    fs.writeFileSync(path.join(runDir, 'notes.txt'), 'not a record');

    assert.equal(clearRunRecords(runDir, null), 3);
    assert.deepEqual(left(runDir), ['notes.txt']);
  });

  test("a sharded run keeps its sibling shards' records and replaces its own", () => {
    const runDir = path.join(tempDir(), 'runs', 'snapshot');
    writeRecord(runDir, 'shard-1-of-2.json', { index: 1, total: 2 });
    writeRecord(runDir, 'shard-2-of-2.json', { index: 2, total: 2 });
    writeRecord(runDir, 'shard-1-of-3.json', { index: 1, total: 3 });
    writeRecord(runDir, 'unsharded.json', null);
    fs.writeFileSync(path.join(runDir, 'unreadable.json'), '{');

    clearRunRecords(runDir, { index: 2, total: 2 });
    assert.deepEqual(left(runDir), ['shard-1-of-2.json']);
  });

  test('a run folder that does not exist yet is fine', () => {
    assert.equal(clearRunRecords(path.join(tempDir(), 'runs', 'snapshot'), null), 0);
  });
});

describe('niddyGlobalSetup', () => {
  test("clears only the current run's folder, in every project's output folder", () => {
    const root = tempDir();
    writeRecord(path.join(root, '.niddy', 'runs', 'snapshot'), 'a.json', null);
    writeRecord(path.join(root, '.niddy', 'runs', 'naive'), 'b.json', null);
    writeRecord(path.join(root, 'custom', 'runs', 'snapshot'), 'c.json', null);
    const config = { shard: null, projects: [{ use: {} }, { use: { niddyOutDir: 'custom' } }] };

    const cwd = process.cwd();
    const env = { ...process.env };
    try {
      process.chdir(root);
      delete process.env.NIDDY_RUN;
      delete process.env.NIDDY_MODE;
      niddyGlobalSetup(config as unknown as Parameters<typeof niddyGlobalSetup>[0]);
    } finally {
      process.chdir(cwd);
      process.env = env;
    }

    assert.deepEqual(left(path.join(root, '.niddy', 'runs', 'snapshot')), []);
    assert.deepEqual(left(path.join(root, 'custom', 'runs', 'snapshot')), []);
    assert.deepEqual(left(path.join(root, '.niddy', 'runs', 'naive')), ['b.json']);
  });
});

describe('runNameFromEnv', () => {
  test('NIDDY_RUN wins, then NIDDY_MODE, then snapshot', () => {
    assert.equal(runNameFromEnv({ NIDDY_RUN: 'keep', NIDDY_MODE: 'naive' }), 'keep');
    assert.equal(runNameFromEnv({ NIDDY_MODE: 'naive' }), 'naive');
    assert.equal(runNameFromEnv({}), 'snapshot');
  });
});
