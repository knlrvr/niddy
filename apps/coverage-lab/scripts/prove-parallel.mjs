// Proves recording holds up under parallel workers: runs the lab three times with
// fullyParallel and two workers, and grades each run with check.mjs.
//
//   node scripts/prove-parallel.mjs [runs]     (default 3; build the app first)
//
// A run counts only if Playwright's own report shows both worker slots in use, so "passed with
// two workers" can't come from a run that quietly used one. Exits 1 unless every run passes.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const runs = Number(process.argv[2] ?? 3);
const shell = process.platform === 'win32';
const results = [];

for (let i = 1; i <= runs; i++) {
  const run = `parallel-${i}`;
  console.log(`\n=== ${run}: fullyParallel, 2 workers ===`);
  const env = { ...process.env, NIDDY_LAB_PARALLEL: '1', NIDDY_RUN: run };
  const pw = spawnSync('npx', ['playwright', 'test'], { cwd: root, env, encoding: 'utf8', shell });
  if (pw.status !== 0) {
    console.log(pw.stdout, pw.stderr);
    results.push({ run, pass: false, why: `playwright exited ${pw.status}` });
    continue;
  }

  const report = JSON.parse(fs.readFileSync(path.join(root, '.niddy', 'playwright', `${run}.json`), 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  const slots = new Set(report.suites.flatMap(specs).flatMap((s) => s.tests.flatMap((t) => t.results.map((r) => r.parallelIndex))));
  if (slots.size < 2) {
    results.push({ run, pass: false, why: `Playwright used ${slots.size} worker slot(s), not 2` });
    continue;
  }

  const check = spawnSync(process.execPath, [path.join(root, 'scripts', 'check.mjs'), run], { cwd: root, encoding: 'utf8' });
  console.log(check.stdout.trim());
  results.push({ run, pass: check.status === 0, why: check.status === 0 ? '' : 'check.mjs found problems' });
}

console.log('\n=== parallel proof ===');
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.run}${r.why ? `: ${r.why}` : ''}`);
const passed = results.filter((r) => r.pass).length;
console.log(`--> ${passed} of ${runs} runs recorded every test as expected with two workers`);
process.exit(passed === runs ? 0 : 1);
