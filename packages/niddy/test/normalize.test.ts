// Unit tests for normalization, and for loading a test's runs from a manifest's run folders.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EventsFile, RecordedEvent } from '../src/events.ts';
import { IdNames, normalizeDates, normalizeEvents, shortUrl, urlTemplate } from '../src/flake/normalize.ts';
import { loadRuns } from '../src/flake/runs.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('normalizeDates', () => {
  test('replaces the common ways of writing a date or a time', () => {
    for (const s of ['2026-12-22', '2026-12-22T10:04:05.123Z', 'Tue Dec 22 2026 10:04:05 GMT+0000 (Coordinated Universal Time)', 'Tuesday, December 22', 'December 22, 2026', '22 December 2026', '12/22/2026', '10:04 PM', '1766397845123']) {
      assert.equal(normalizeDates(`at ${s}.`), 'at <date>.', s);
    }
  });

  test('leaves prices, counts and versions alone', () => {
    assert.equal(normalizeDates('4 in store, $129.99, v1.2.3, 2026 items'), '4 in store, $129.99, v1.2.3, 2026 items');
  });
});

describe('IdNames', () => {
  test('renames each ID in order of first appearance, and the same ID the same way', () => {
    const ids = new IdNames();
    assert.equal(ids.text('order 3f2b8c1e-9d4a-4b7e-8f6a-2c1d0e9b8a7f for user 884213'), 'order <id1> for user <id2>');
    assert.equal(ids.text('opened 3f2b8c1e-9d4a-4b7e-8f6a-2c1d0e9b8a7f and ORD-88A1B2C3'), 'opened <id1> and ORD-<id3>');
  });

  test('another run starts from <id1>, so the same story reads the same', () => {
    const a = new IdNames();
    const b = new IdNames();
    assert.equal(a.text('created 1234567 then 7654321'), b.text('created 9999999 then 1111111'));
  });

  test('leaves short numbers and words: they can be what the test checks', () => {
    assert.equal(new IdNames().text('4 in store, 12 reviews, checkout'), '4 in store, 12 reviews, checkout');
  });
});

describe('urlTemplate', () => {
  test('ID-like path segments become :id, query names are sorted, the host stays', () => {
    assert.equal(urlTemplate('http://shop.test/api/orders/88213/items/3f2b8c1e-9d4a-4b7e-8f6a-2c1d0e9b8a7f?sort&page'), 'http://shop.test/api/orders/:id/items/:id?page&sort');
    assert.equal(urlTemplate('http://shop.test/api/returns/<secret>'), 'http://shop.test/api/returns/:id');
  });

  test('keeps words, file names and versions', () => {
    assert.equal(urlTemplate('http://shop.test/_next/static/chunks/app-4f3a.js'), 'http://shop.test/_next/static/chunks/app-4f3a.js');
    assert.equal(urlTemplate('http://shop.test/api/v2/picks/saved'), 'http://shop.test/api/v2/picks/saved');
    assert.equal(shortUrl('http://shop.test/api/picks?season'), '/api/picks?season');
  });
});

const recording = (events: RecordedEvent[]): Pick<EventsFile, 'events' | 'state'> => ({
  events,
  state: {
    cookies: [{ name: 'sid', domain: 'shop.test', path: '/', start: false, end: true, changed: null }],
    storage: [{ area: 'local', origin: 'http://shop.test', key: 'cart', start: true, end: true, changed: true }],
  },
});

describe('normalizeEvents', () => {
  test('keys events by what they are, pairs responses with requests, keeps timing', () => {
    const run = normalizeEvents(
      recording([
        { t: 40, kind: 'response', page: 0, id: 1, status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, durationMs: 31, bodyHash: 'ab12' },
        { t: 9, kind: 'request', page: 0, id: 1, method: 'GET', url: 'http://shop.test/api/orders/8821?expand', resourceType: 'fetch', headers: {} },
        { t: 50, kind: 'action', page: 0, type: 'click', target: { tag: 'button', testId: 'checkout', text: 'Check out' } },
        { t: 55, kind: 'action', page: 0, type: 'keydown', key: 'Enter', target: { tag: 'input', name: 'q', type: 'search' } },
        { t: 60, kind: 'console', page: 0, level: 'warn', text: 'order 8821773 placed at 2026-12-22T10:00:00Z' },
        { t: 61, kind: 'pageerror', page: 0, name: 'TypeError', message: 'cannot read 3f2b8c1e-9d4a-4b7e-8f6a-2c1d0e9b8a7f', stack: [] },
        { t: 2, kind: 'navigation', page: 0, url: 'http://shop.test/orders/8821' },
      ]),
    );
    assert.deepEqual(
      run.events.map((e) => [e.t, e.key]),
      [
        [2, 'navigate http://shop.test/orders/:id'],
        [9, 'request GET http://shop.test/api/orders/:id?expand'],
        [40, 'response GET http://shop.test/api/orders/:id?expand'],
        [50, 'click button "Check out" [testid=checkout]'],
        [55, 'keydown Enter input [name=q] [type=search]'],
        [60, 'console.warn order <id1> placed at <date>'],
        [61, 'page error TypeError: cannot read <id2>'],
      ],
    );
    const response = run.events[2];
    assert.deepEqual(response.headers, { 'content-type': 'application/json' });
    assert.equal(response.durationMs, 31);
    assert.equal(response.request, 'GET http://shop.test/api/orders/:id?expand');
    assert.deepEqual(run.state, [
      { kind: 'cookie', key: 'shop.test/ sid', start: false, end: true, changed: null },
      { kind: 'local', key: 'http://shop.test cart', start: true, end: true, changed: true },
    ]);
  });

  test('compares only the headers asked for', () => {
    const run = normalizeEvents(
      recording([
        { t: 1, kind: 'request', page: 0, id: 0, method: 'GET', url: 'http://a.test/x', resourceType: 'fetch', headers: {} },
        { t: 2, kind: 'response', page: 0, id: 0, status: 200, headers: { 'content-type': 'text/html', 'x-request-id': 'req-88213' } },
      ]),
      { headers: ['x-request-id'] },
    );
    assert.deepEqual(run.events[1].headers, { 'x-request-id': 'req-<id1>' });
  });
});

describe('loadRuns', () => {
  test("reads the test's attempts with event recordings from each run folder, and says what it skipped", () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-runs-'));
    dirs.push(outDir);
    const test = { file: 'tests/a.spec.ts', titlePath: ['buys'], project: '' };
    const write = (run: string, name: string, status: string, events: boolean, other = false) => {
      const dir = path.join(outDir, 'runs', run);
      fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
      const attempt = { status, retry: 0, worker: 1, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 1, durationMs: 9 };
      const recordTest = { ...test, id: `id-${name}`, ...(other ? { titlePath: ['other'] } : {}) };
      fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ test: recordTest, attempt, env: { browser: '161' }, stress: { cpu: 4 }, events: events ? { file: `events/${name}.json`, policy: 'p1' } : null }));
      if (events) fs.writeFileSync(path.join(dir, 'events', `${name}.json`), JSON.stringify(recording([{ t: 3, kind: 'load', page: 0, event: 'load' }])));
    };
    write('b1', 'r0', 'passed', true);
    write('b1', 'r1', 'timedOut', true);
    write('b1', 'r2', 'failed', false);
    write('b1', 'x', 'failed', true, true);
    write('b2', 'r0', 'skipped', true);
    const { runs, skipped } = loadRuns(outDir, ['b1', 'b2', 'gone'], test);
    assert.deepEqual(
      runs.map((r) => [r.execution, r.record, r.outcome, r.status, r.policy, r.stress?.cpu, r.events[0].key]),
      [
        ['b1', 'r0.json', 'passed', 'passed', 'p1', 4, 'load'],
        ['b1', 'r1.json', 'failed', 'timedOut', 'p1', 4, 'load'],
      ],
    );
    assert.deepEqual(skipped, ['b1/r2.json: no event recording', 'gone: the run folder is gone']);
  });
});
