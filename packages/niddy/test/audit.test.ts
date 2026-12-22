// Unit tests for the audit ledger: a run's tests and result, raw misses, and the append-only file.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendToLedger, auditedTests, LEDGER_SCHEMA, LedgerError, lineHash, rawMisses, readLedger, suiteResult, type AuditedTest, type LedgerEntry } from '../src/audit.ts';
import type { RunRecord } from '../src/coverage-map.ts';
import type { Selection } from '../src/select.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tempLedger = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-ledger-'));
  dirs.push(dir);
  return path.join(dir, 'audit', 'ledger.jsonl');
};

const record = (id: string, retry: number, status: string, file = 'tests/cart.spec.ts', title = id, project = 'chromium') =>
  ({ schema: 5, test: { id, file, titlePath: [title], project }, attempt: { retry, status, durationMs: 1 }, incomplete: false, touched: [] }) as RunRecord;

const tested = (id: string, attempts: string[], file = 'tests/cart.spec.ts', project = 'chromium'): AuditedTest => ({ id, file, titlePath: [id], project, attempts });

const selection = (ids: string[], files: string[] = [], runAll: Selection['runAll'] = []): Selection => ({
  runAll,
  tests: ids.map((id) => ({ id, file: 'tests/cart.spec.ts', titlePath: [id], project: 'chromium', reasons: ['touched src/cart.ts (modified)'] })),
  files: files.map((file) => ({ file, reasons: ['the test file changed'] })),
  ignored: [],
  total: 10,
});

describe('auditedTests and suiteResult', () => {
  test('gathers attempts per test in retry order, and counts a pass after a failure as flaky', () => {
    const tests = auditedTests([record('b', 1, 'passed'), record('a', 0, 'passed'), record('b', 0, 'failed'), record('c', 0, 'timedOut'), record('d', 0, 'skipped')]);
    assert.deepEqual(
      tests.map((t) => [t.id, t.attempts]),
      [
        ['a', ['passed']],
        ['b', ['failed', 'passed']],
        ['c', ['timedOut']],
        ['d', ['skipped']],
      ],
    );
    assert.deepEqual(suiteResult(tests), { tests: 4, passed: 1, failed: 1, flaky: 1, skipped: 1 });
  });
});

describe('rawMisses', () => {
  const run = [tested('picked', ['failed']), tested('skipped-fails', ['failed']), tested('skipped-flaky', ['failed', 'passed']), tested('skipped-passes', ['passed'])];

  test('a failure in a test the selection skipped is a miss, flaky or not', () => {
    assert.deepEqual(
      rawMisses(selection(['picked']), run).map((t) => t.id),
      ['skipped-fails', 'skipped-flaky'],
    );
  });

  test('running everything misses nothing', () => {
    assert.deepEqual(rawMisses(selection([], [], [{ rule: 'config', reason: 'playwright.config.ts changed' }]), run), []);
  });

  test('a test in a file that runs whole, or with the same project, file and title under a new ID, was selected', () => {
    const renamed = [tested('new-id', ['failed']), tested('other', ['failed'], 'tests/search.spec.ts')];
    const s = selection(['old-id'], ['tests/search.spec.ts']);
    s.tests[0].titlePath = ['new-id'];
    assert.deepEqual(rawMisses(s, renamed), []);
    // The same title in another project is another test.
    assert.deepEqual(rawMisses(s, [tested('new-id', ['failed'], 'tests/cart.spec.ts', 'firefox')]).map((t) => t.project), ['firefox']);
  });
});

describe('the ledger', () => {
  const entry = (commit: string): Omit<LedgerEntry, 'prev'> => ({
    schema: LEDGER_SCHEMA,
    recordedAt: '2026-12-22T00:00:00.000Z',
    commit,
    base: 'main',
    mergeBase: 'm',
    mapCommit: 'm',
    pullRequest: null,
    run: 'snapshot',
    selection: { runAll: [], tests: ['a'], files: [], total: 2 },
    suite: { tests: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 },
    misses: [tested('b', ['failed'])],
  });

  test('each line names the hash of the one before, and earlier lines stay byte for byte', () => {
    const file = tempLedger();
    appendToLedger(file, entry('c1'));
    const first = fs.readFileSync(file, 'utf8');
    appendToLedger(file, entry('c2'));
    // The same commit again is a second line, not a replacement.
    appendToLedger(file, entry('c2'));
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.startsWith(first));
    const { lines, entries } = readLedger(file);
    assert.equal(lines.length, 3);
    assert.deepEqual(
      entries.map((e) => [e.commit, e.prev]),
      [
        ['c1', null],
        ['c2', lineHash(lines[0])],
        ['c2', lineHash(lines[1])],
      ],
    );
    assert.deepEqual(entries[0].misses, [tested('b', ['failed'])]);
  });

  test('refuses to add to a ledger whose earlier line was changed, and leaves the file as it is', () => {
    const file = tempLedger();
    appendToLedger(file, entry('c1'));
    appendToLedger(file, entry('c2'));
    // Erasing the first line's miss, leaving valid JSON.
    const tampered = fs.readFileSync(file, 'utf8').replace(/"misses":\[.*?\}\]/, '"misses":[]');
    assert.equal(JSON.parse(tampered.split('\n')[0]).misses.length, 0);
    assert.notEqual(tampered, fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, tampered);
    assert.throws(() => appendToLedger(file, entry('c3')), (e: Error) => e instanceof LedgerError && /line 2, doesn't follow line 1: line 1 was changed/.test(e.message));
    assert.equal(fs.readFileSync(file, 'utf8'), tampered);
  });

  test('refuses a dropped first line, a cut-short last line, and a line that isn’t JSON', () => {
    const file = tempLedger();
    appendToLedger(file, entry('c1'));
    appendToLedger(file, entry('c2'));
    const [, second] = fs.readFileSync(file, 'utf8').split('\n');
    fs.writeFileSync(file, `${second}\n`);
    assert.throws(() => readLedger(file), /line 1, doesn't follow line 0: the first line names a line before it/);
    fs.writeFileSync(file, second.slice(0, 40));
    assert.throws(() => readLedger(file), /doesn't end with a newline/);
    fs.writeFileSync(file, 'not json\n');
    assert.throws(() => readLedger(file), /line 1, isn't JSON/);
  });

  test('a missing or empty ledger is empty', () => {
    const file = tempLedger();
    assert.deepEqual(readLedger(file), { lines: [], entries: [] });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    assert.deepEqual(readLedger(file).entries, []);
  });
});
