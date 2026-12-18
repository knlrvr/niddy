// Runs `niddy map` on hand-written records: one test with a failed attempt and a passing retry,
// and one test that passed first time.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/niddy.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-cli-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function record(id: string, title: string, retry: number, status: string, touched: string[]) {
  return {
    schema: 2,
    run: 'lab',
    mode: 'snapshot',
    test: { id, file: 'tests/cart.spec.ts', title, titlePath: [title], project: '' },
    attempt: { retry, repeatEachIndex: 0, status, durationMs: 10, worker: retry, parallelIndex: 0, shard: null, earlierTestsInWorker: [] },
    incomplete: false,
    executed: touched,
    evaluated: [],
    touched,
    unmappedScripts: [],
    errors: [],
  };
}

const runDir = path.join(dir, 'runs', 'lab');
fs.mkdirSync(runDir, { recursive: true });
const records = [
  record('t-flaky', 'adds a reel', 0, 'failed', ['src/cart.ts', 'src/price.ts']),
  record('t-flaky', 'adds a reel', 1, 'passed', ['src/cart.ts', 'src/price.ts']),
  record('t-steady', 'shows the total', 0, 'passed', ['src/cart.ts']),
];
records.forEach((r, i) => fs.writeFileSync(path.join(runDir, `${i}.json`), JSON.stringify(r)));

test('niddy map lists every attempt but counts each test once', () => {
  const out = spawnSync(process.execPath, [cli, 'map', '--dir', dir], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /2 tests \(3 attempts\), 2 source files/);
  assert.match(out.stdout, /adds a reel {2}\(retry 0: failed\)/);
  assert.match(out.stdout, /adds a reel {2}\(retry 1: passed\)/);
  // src/cart.ts was touched by three attempts of two tests.
  assert.match(out.stdout, /^ +2 {2}src\/cart\.ts$/m);
  assert.match(out.stdout, /^ +1 {2}src\/price\.ts$/m);
});
