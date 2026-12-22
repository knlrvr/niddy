// Unit tests for niddy's no-source-code rule: the writers' guard, and the scan of records and maps.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMap, writeMap } from '../src/coverage-map.ts';
import { findSourceLeaks, refuseSourcesContent, scanForSource, sourceLines, withoutUrlSecrets } from '../src/privacy.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const CART = `import { price } from './price';

export function cartTotal(items: { price: number; qty: number }[]) {
  return items.reduce((sum, item) => sum + price(item.price) * item.qty, 0);
}
`;
const PRICE = `export const price = (cents: number) => Math.round(cents * 1.2);\n`;

describe('refuseSourcesContent', () => {
  test('throws on a sourcesContent field at any depth', () => {
    assert.throws(() => refuseSourcesContent(JSON.stringify({ a: { b: [{ sourcesContent: ['x'] }] } }), 'the map'), /refused to write the map/);
  });

  test("lets the word through as text, such as a test's title", () => {
    assert.doesNotThrow(() => refuseSourcesContent(JSON.stringify({ title: 'drops "sourcesContent": from maps' }), 'a record'));
  });

  test('stops writeMap before anything is written', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-privacy-'));
    dirs.push(dir);
    const map = buildMap([], { commit: 'c', dirty: false, repository: null, run: 'r', collectorVersion: '0', lockfile: null, build: null });
    const file = path.join(dir, 'maps', 'c.json.gz');
    assert.throws(() => writeMap(file, { ...map, meta: { ...map.meta, sourcesContent: [CART] } as typeof map.meta }), /sourcesContent/);
    assert.equal(fs.existsSync(file), false);
  });
});

describe('findSourceLeaks', () => {
  const lines = sourceLines(new Map([['src/cart.ts', CART], ['src/price.ts', PRICE]]));

  test('only long lines of code identify a file', () => {
    assert.deepEqual([...lines.keys()], [
      "import { price } from './price';",
      'export function cartTotal(items: { price: number; qty: number }[]) {',
      'return items.reduce((sum, item) => sum + price(item.price) * item.qty, 0);',
      'export const price = (cents: number) => Math.round(cents * 1.2);',
    ]);
  });

  test('finds a line of source inside any string, and says where', () => {
    const record = { touched: ['src/cart.ts'], errors: [`TypeError at\n  return items.reduce((sum, item) => sum + price(item.price) * item.qty, 0);\n`] };
    assert.deepEqual(findSourceLeaks(record, lines), ['errors[0] holds a line of src/cart.ts:4']);
  });

  test('finds a sourcesContent field and source used as a key', () => {
    const map = { files: { [PRICE.trim()]: [] }, meta: { maps: [{ sourcesContent: null }] } };
    assert.deepEqual(findSourceLeaks(map, lines), [
      'files.export const price = (cents: number) => Math.round(cents * 1.2); (key) holds a line of src/price.ts:1',
      'meta.maps[0].sourcesContent is a sourcesContent field',
    ]);
  });

  test("passes a real record's paths, titles, URLs and versions", () => {
    const record = {
      test: { id: 'abc', file: 'tests/cart.spec.ts', titlePath: ['cart', 'adds a reel and shows the total'], project: 'chromium' },
      touched: ['src/cart.ts', 'src/price.ts'],
      unmappedScripts: ['http://localhost:4173/assets/vendor-AbC123.js'],
      sourceMaps: ['named relative'],
      env: { playwright: '1.66.1', browser: '161.0.8219.4' },
    };
    assert.deepEqual(findSourceLeaks(record, lines), []);
  });
});

describe('withoutUrlSecrets', () => {
  test('drops the query, the fragment and any user name and password', () => {
    assert.equal(withoutUrlSecrets('https://maps.example.com/js/api.js?key=AIzaSecret&v=3#init'), 'https://maps.example.com/js/api.js');
    assert.equal(withoutUrlSecrets('https://user:hunter2@cdn.example.com:8443/@scope/pkg/x.js'), 'https://cdn.example.com:8443/@scope/pkg/x.js');
    assert.equal(withoutUrlSecrets('http://localhost:4173/#token=abc'), 'http://localhost:4173/');
  });

  test('cuts every URL in a message and leaves the rest alone', () => {
    assert.equal(
      withoutUrlSecrets('iframe https://pay.example.com/frame?session=s3cr3t closed before its last coverage was read; see "https://a.example/b?x=1".'),
      'iframe https://pay.example.com/frame closed before its last coverage was read; see "https://a.example/b".',
    );
    assert.equal(withoutUrlSecrets('worker coverage: Target closed (id=4?)'), 'worker coverage: Target closed (id=4?)');
    assert.equal(withoutUrlSecrets('http://localhost:4173/assets/vendor-AbC123.js'), 'http://localhost:4173/assets/vendor-AbC123.js');
  });
});

describe('scanForSource', () => {
  function project() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-privacy-'));
    dirs.push(root);
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'cart.ts'), CART);
    fs.writeFileSync(path.join(root, 'src', 'price.ts'), PRICE);
    const runDir = path.join(root, '.niddy', 'runs', 'snapshot');
    fs.mkdirSync(runDir, { recursive: true });
    const record = (name: string, value: object) => fs.writeFileSync(path.join(runDir, `${name}.json`), JSON.stringify(value));
    record('a', { test: { id: 'a' }, touched: ['src/cart.ts'] });
    record('b', { test: { id: 'b' }, touched: ['src/price.ts'] });
    const map = buildMap([], { commit: 'c', dirty: false, repository: null, run: 'snapshot', collectorVersion: '0', lockfile: null, build: null });
    writeMap(path.join(root, '.niddy', 'maps', 'c.json.gz'), { ...map, files: { 'src/cart.ts': [] } });
    return { root, runDir, record, scan: () => scanForSource(root, [runDir], [path.join(root, '.niddy', 'maps')]) };
  }

  test('passes clean records and maps', () => {
    const { scan } = project();
    assert.deepEqual(scan(), { records: 2, maps: 1, events: 0, leaks: [] });
  });

  test('scans event recordings too, and counts them apart from records', () => {
    const { runDir, scan } = project();
    fs.mkdirSync(path.join(runDir, 'events'));
    fs.writeFileSync(path.join(runDir, 'events', 'a.json'), JSON.stringify({ events: [{ kind: 'console', text: `logged ${CART.split('\n')[3].trim()}` }] }));
    const result = scan();
    assert.equal(result.records, 2);
    assert.equal(result.events, 1);
    assert.deepEqual(result.leaks, [path.join('.niddy', 'runs', 'snapshot', 'events', 'a.json') + ': events[0].text holds a line of src/cart.ts:4']);
  });

  test("catches a record holding another test's file", () => {
    const { record, scan } = project();
    record('a', { test: { id: 'a' }, touched: ['src/cart.ts'], errors: [`at ${PRICE.trim()}`] });
    assert.deepEqual(scan().leaks, [path.join('.niddy', 'runs', 'snapshot', 'a.json') + ': errors[0] holds a line of src/price.ts:1']);
  });

  test('catches a sourcesContent field written past the guard', () => {
    const { record, scan } = project();
    record('b', { test: { id: 'b' }, touched: ['src/price.ts'], sourcesContent: [] });
    assert.deepEqual(scan().leaks, [path.join('.niddy', 'runs', 'snapshot', 'b.json') + ': sourcesContent is a sourcesContent field']);
  });
});
