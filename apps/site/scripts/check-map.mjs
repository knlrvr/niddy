// Saves the last run as a map with `niddy record`, then checks that the map holds the same
// test-to-file pairs as the run's own records, which are what `niddy map` prints for each attempt.
// The records are read here directly, not through niddy's map code. Run after the site suite.
//
//   node scripts/check-map.mjs

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-site-map-')), 'map.json.gz');
const niddy = (...args) => execFileSync('npx', ['niddy', ...args], { encoding: 'utf8' });

console.log(niddy('record', '--run', 'snapshot', '--commit', 'check', '--out', out).trim());
const pairs = (json) =>
  Object.entries(JSON.parse(json).tests)
    .flatMap(([id, t]) => t.touched.map((f) => `${id} ${f}`))
    .sort();
// Each record is one attempt; a test's pairs are those of all its attempts.
const runDir = path.join('.niddy', 'runs', 'snapshot');
const fromRun = [
  ...new Set(
    fs
      .readdirSync(runDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')))
      .flatMap((r) => r.touched.map((f) => `${r.test.id} ${f}`)),
  ),
].sort();
const fromMap = pairs(niddy('map', '--map', out, '--json'));
fs.rmSync(path.dirname(out), { recursive: true, force: true });

const missing = fromRun.filter((p) => !fromMap.includes(p));
const extra = fromMap.filter((p) => !fromRun.includes(p));
if (fromRun.length === 0 || missing.length || extra.length) {
  console.error(`The map doesn't match the run: ${fromRun.length} pairs in the run, ${missing.length} missing from the map, ${extra.length} extra.`);
  process.exit(1);
}
console.log(`The map holds the run's ${fromRun.length} test-to-file pairs.`);
