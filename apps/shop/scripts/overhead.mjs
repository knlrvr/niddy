// Measures what recording costs: runs the storefront suite with niddy off and on, alternating,
// and compares Playwright's own timings.
//
//   node scripts/overhead.mjs [runs]   (default 5 of each; builds the app first)
//
// Recording off is NIDDY_MODE=off: the same fixture, returning before it records anything. One
// warm-up run comes first and isn't counted. Two numbers per run, both from Playwright's JSON
// report: the suite's wall time, and the sum of every test's duration (which includes niddy's
// fixture work, but not browser or server startup). Writes .niddy/overhead.md.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const runs = Number(process.argv[2] ?? 5);
const shell = process.platform === 'win32';

const build = spawnSync('npx', ['next', 'build'], { cwd: root, encoding: 'utf8', shell });
if (build.status !== 0) {
  console.log(build.stdout, build.stderr);
  process.exit(1);
}

const modes = {
  off: { NIDDY_MODE: 'off', NIDDY_RUN: 'overhead-off' },
  on: { NIDDY_MODE: 'snapshot', NIDDY_RUN: 'overhead-on' },
};

/** One full run; returns Playwright's wall time and summed test time, in ms. */
function measure(mode) {
  const env = { ...process.env, ...modes[mode] };
  const pw = spawnSync('npx', ['playwright', 'test'], { cwd: root, env, encoding: 'utf8', shell });
  const reportFile = path.join(root, '.niddy', 'playwright', `${modes[mode].NIDDY_RUN}.json`);
  if (pw.status !== 0 || !fs.existsSync(reportFile)) {
    console.log(pw.stdout, pw.stderr);
    process.exit(1);
  }
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  const results = report.suites.flatMap(specs).flatMap((s) => s.tests.flatMap((t) => t.results));
  return { wall: report.stats.duration, tests: results.reduce((sum, r) => sum + r.duration, 0), count: results.length };
}

console.log('warm-up run (not counted)');
measure('off');
const samples = { off: [], on: [] };
for (let i = 1; i <= runs; i++) {
  for (const mode of ['off', 'on']) {
    const m = measure(mode);
    samples[mode].push(m);
    console.log(`run ${i}, recording ${mode}: wall ${(m.wall / 1000).toFixed(2)} s, tests ${(m.tests / 1000).toFixed(2)} s (${m.count} attempts)`);
  }
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`;
const summary = (key) => {
  const off = samples.off.map((m) => m[key]);
  const on = samples.on.map((m) => m[key]);
  const overhead = median(on) / median(off) - 1;
  return {
    row: (label) =>
      `| ${label} | ${seconds(median(off))} (${seconds(Math.min(...off))} to ${seconds(Math.max(...off))}) | ${seconds(median(on))} (${seconds(Math.min(...on))} to ${seconds(Math.max(...on))}) | ${(overhead * 100).toFixed(1)}% |`,
    overhead,
  };
};

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const chromeVersion = browser.version();
await browser.close();
const wall = summary('wall');
const tests = summary('tests');
const lines = [
  '# Recording overhead on the storefront',
  '',
  `${runs} ${runs === 1 ? 'run' : 'runs'} each way, alternating, after one warm-up. ${samples.on[0].count} attempts per run. Chrome ${chromeVersion}, Node ${process.version}, ${os.type()} ${os.release()} (${os.arch()}), ${os.cpus().length} CPUs.`,
  '',
  '| Measure | Recording off: median (range) | Recording on: median (range) | Overhead |',
  '| --- | --- | --- | --- |',
  wall.row('Suite wall time'),
  tests.row('Total test time'),
  '',
];
fs.writeFileSync(path.join(root, '.niddy', 'overhead.md'), lines.join('\n'));
console.log(`\n${lines.join('\n')}`);
console.log('Report written to .niddy/overhead.md');
