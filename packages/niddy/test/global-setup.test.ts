import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import niddyGlobalSetup, { clearRunRecords, pruneEventRecordings, runNameFromEnv } from '../src/global-setup.ts';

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

describe('event recordings', () => {
  const writeEvents = (runDir: string, name: string) => {
    fs.mkdirSync(path.join(runDir, 'events'), { recursive: true });
    fs.writeFileSync(path.join(runDir, 'events', name), '{}');
  };

  test("go with their records, and stay with a sibling shard's", () => {
    const runDir = path.join(tempDir(), 'runs', 'snapshot');
    writeRecord(runDir, 'mine.json', { index: 1, total: 2 });
    writeRecord(runDir, 'sibling.json', { index: 2, total: 2 });
    writeEvents(runDir, 'mine.json');
    writeEvents(runDir, 'sibling.json');
    writeEvents(runDir, 'orphan.json');

    clearRunRecords(runDir, { index: 1, total: 2 });
    assert.deepEqual(left(path.join(runDir, 'events')), ['sibling.json']);
  });

  test('older than the retention are deleted from every run folder, newer ones kept', () => {
    const runs = path.join(tempDir(), 'runs');
    const now = Date.parse('2026-12-22T12:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    for (const [run, name, age] of [['a', 'old.json', 15], ['a', 'new.json', 13], ['b', 'old.json', 30]] as const) {
      writeEvents(path.join(runs, run), name);
      const time = new Date(now - age * day);
      fs.utimesSync(path.join(runs, run, 'events', name), time, time);
    }
    writeRecord(path.join(runs, 'b'), 'old.json', null);
    const time = new Date(now - 30 * day);
    fs.utimesSync(path.join(runs, 'b', 'old.json'), time, time);

    assert.equal(pruneEventRecordings(runs, 14, now), 2);
    assert.deepEqual(left(path.join(runs, 'a', 'events')), ['new.json']);
    assert.deepEqual(left(path.join(runs, 'b', 'events')), []);
    // Records hold no user data, and aren't the retention's to remove.
    assert.deepEqual(left(path.join(runs, 'b')), ['events', 'old.json']);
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

  test("prunes event recordings by the shortest retainDays of the projects sharing a folder, or 14 days", () => {
    const root = tempDir();
    const day = 24 * 60 * 60 * 1000;
    const write = (outDir: string, name: string, age: number) => {
      const dir = path.join(root, outDir, 'runs', 'kept-run', 'events');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), '{}');
      const time = new Date(Date.now() - age * day);
      fs.utimesSync(path.join(dir, name), time, time);
    };
    write('.niddy', 'three-days.json', 3);
    write('.niddy', 'one-day.json', 1);
    write('other', 'ten-days.json', 10);
    write('other', 'twenty-days.json', 20);
    const config = {
      shard: null,
      projects: [{ use: { niddyEvents: { retainDays: 7 } } }, { use: { niddyEvents: { retainDays: 2 } } }, { use: { niddyOutDir: 'other', niddyEvents: false } }],
    };

    const cwd = process.cwd();
    try {
      process.chdir(root);
      niddyGlobalSetup(config as unknown as Parameters<typeof niddyGlobalSetup>[0]);
    } finally {
      process.chdir(cwd);
    }

    assert.deepEqual(left(path.join(root, '.niddy', 'runs', 'kept-run', 'events')), ['one-day.json']);
    assert.deepEqual(left(path.join(root, 'other', 'runs', 'kept-run', 'events')), ['ten-days.json']);
  });
});

describe('runNameFromEnv', () => {
  test('NIDDY_RUN wins, then NIDDY_MODE, then snapshot', () => {
    assert.equal(runNameFromEnv({ NIDDY_RUN: 'keep', NIDDY_MODE: 'naive' }), 'keep');
    assert.equal(runNameFromEnv({ NIDDY_MODE: 'naive' }), 'naive');
    assert.equal(runNameFromEnv({}), 'snapshot');
  });
});
