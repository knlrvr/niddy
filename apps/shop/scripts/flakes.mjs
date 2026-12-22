// Proves the planted flakes are flaky: in the flaky storefront (flaky-shop.mjs), every test in
// tests/flaky runs N times (--repeat-each, default 20) on two workers with event recording on,
// and each planted test must both pass and fail. A test the patches don't name as planted must
// pass every time.
//
//   node scripts/flakes.mjs [<flake name>...] [--repeat N] [--write] [--keep <dir>]
//
// Prints each test's failure rate. --write also writes the table to flakes/RESULTS.md; --keep
// leaves the built clone, with its records and event recordings, in <dir>/repo.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { flakesDir, outcomes, readFlakes, withFlakyShop } from './flaky-shop.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const repeat = Number(option('--repeat') ?? 20);
const keep = option('--keep');
const write = args.includes('--write');
const flakes = readFlakes(args.filter((a) => !a.startsWith('--')));

const rows = withFlakyShop(
  flakes,
  (app) => {
    console.log(`Running the flaky suite ${repeat} times…`);
    // CI=1: Playwright starts its own server rather than reuse one on the port.
    const env = { ...process.env, CI: '1', NEXT_TELEMETRY_DISABLED: '1', NIDDY_RUN: 'flaky' };
    const run = spawnSync('npx', ['playwright', 'test', '-c', 'playwright.flaky.config.ts', '--repeat-each', String(repeat)], { cwd: app, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const reportFile = path.join(app, '.niddy', 'playwright', 'flaky.json');
    if (!fs.existsSync(reportFile)) throw new Error(`The flaky suite wrote no report, so it didn't run:\n${`${run.stdout}\n${run.stderr}`.split('\n').slice(-30).join('\n')}`);
    const counts = outcomes(reportFile);
    const planted = new Map(flakes.map((f) => [f.test, f]));
    return [...counts].map(([title, c]) => ({ title, ...c, flake: planted.get(title) ?? null }));
  },
  { keep },
);

const problems = [];
for (const flake of flakes) if (!rows.some((r) => r.title === flake.test)) problems.push(`${flake.name}: no test titled "${flake.test}" ran`);
for (const r of rows) {
  if (r.flake && (r.passed === 0 || r.failed === 0)) problems.push(`${r.flake.name}: "${r.title}" ${r.failed ? 'never passed' : 'never failed'}`);
  if (!r.flake && r.failed) problems.push(`"${r.title}" isn't planted, and failed ${r.failed} of ${r.passed + r.failed}`);
}

const table = [
  '| Flake | Kind | Test | Failed |',
  '| --- | --- | --- | --- |',
  ...rows
    .sort((a, b) => Number(!a.flake) - Number(!b.flake) || (a.flake?.name ?? a.title).localeCompare(b.flake?.name ?? b.title))
    .map((r) => `| ${r.flake ? `\`${r.flake.name}\`` : 'not planted'} | ${r.flake?.kind ?? ''} | ${r.title} | ${r.failed} of ${r.passed + r.failed} |`),
].join('\n');
console.log(`\n${table}\n`);

if (write) {
  const intro = `# Planted flakes: latest run\n\nWritten by \`node scripts/flakes.mjs --write\`: each test in the flaky storefront ran ${repeat} times, on two workers. Each planted test must both pass and fail.\n\n`;
  fs.writeFileSync(path.join(flakesDir, 'RESULTS.md'), `${intro}${table}\n`);
}
if (problems.length) {
  console.error(problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`All ${flakes.length} planted flakes passed and failed.`);
