// Checks whether turning off Chrome's RenderDocument feature (niddyChromiumArgs) changes how apps
// behave: runs the site suite and this lab's suite with and without it, and compares Playwright's
// own result for every test. Coverage isn't graded here; check.mjs does that.
//
//   node scripts/render-document.mjs [rounds]   (default 3; builds both apps first)
//
// Each configuration runs `rounds` times, so a flaky test shows up as flaky in both columns rather
// than as a difference. Writes .niddy/render-document.md. Exits 1 if any test's results differ.

import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const lab = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const repo = path.resolve(lab, '..', '..');
const rounds = Number(process.argv[2] ?? 3);
const shell = process.platform === 'win32';
const outDir = path.join(lab, '.niddy', 'render-document');
fs.mkdirSync(outDir, { recursive: true });

const suites = [
  { name: 'site', dir: path.join(repo, 'apps', 'site') },
  { name: 'lab', dir: lab },
];
const configs = [
  { name: 'off', label: 'RenderDocument off (niddyChromiumArgs)', env: {} },
  { name: 'on', label: "RenderDocument on (Chrome's default)", env: { NIDDY_KEEP_RENDER_DOCUMENT: '1' } },
];

// The browser the suites launch: Playwright's Chromium, or CHROME_PATH as the configs use it.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const chromeVersion = browser.version();
await browser.close();
const playwrightVersion = JSON.parse(
  fs.readFileSync(path.join(repo, 'node_modules', '@playwright', 'test', 'package.json'), 'utf8'),
).version;

for (const suite of suites) {
  const build = spawnSync('npx', ['vite', 'build'], { cwd: suite.dir, encoding: 'utf8', shell });
  if (build.status !== 0) {
    console.log(build.stdout, build.stderr);
    process.exit(1);
  }
}

/** Every test in a Playwright JSON report: its overall status and each attempt's status. */
function readReport(file) {
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tests = new Map();
  const walk = (suite, titles) => {
    const here = suite.title && !suite.title.endsWith('.ts') ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        const key = [spec.file, ...here, spec.title, t.projectName].filter(Boolean).join(' › ');
        tests.set(key, { status: t.status, attempts: t.results.map((r) => r.status).join(', ') });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report.suites) walk(suite, []);
  return { tests, errors: report.errors ?? [] };
}

// results[suite][config] = Map(test key -> [one result per round])
const results = {};
for (const suite of suites) {
  results[suite.name] = {};
  for (const config of configs) {
    const byTest = (results[suite.name][config.name] = new Map());
    for (let round = 1; round <= rounds; round++) {
      const file = path.join(outDir, `${suite.name}-${config.name}-${round}.json`);
      console.log(`${suite.name}, ${config.label}, round ${round} of ${rounds}`);
      const env = {
        ...process.env,
        ...config.env,
        NIDDY_RUN: `render-document-${config.name}`,
        PLAYWRIGHT_JSON_OUTPUT_FILE: file,
      };
      spawnSync('npx', ['playwright', 'test', '--reporter=json'], { cwd: suite.dir, env, encoding: 'utf8', shell });
      if (!fs.existsSync(file)) {
        console.log(`  no report written`);
        process.exit(1);
      }
      const { tests, errors } = readReport(file);
      if (errors.length) console.log(`  ${errors.length} suite error(s): ${errors[0].message?.split('\n')[0]}`);
      for (const [key, result] of tests) {
        if (!byTest.has(key)) byTest.set(key, []);
        byTest.get(key).push(result);
      }
    }
  }
}

const describe = (list) => {
  // "passed ×3", or each round's attempts when they vary.
  const each = list.map((r) => r.attempts);
  return new Set(each).size === 1 ? `${each[0]} ×${each.length}` : each.join(' | ');
};

const lines = [
  '# RenderDocument on and off',
  '',
  `Chrome ${chromeVersion}, Playwright ${playwrightVersion}, Node ${process.version}, ${os.type()} ${os.release()} (${os.arch()}). ${rounds} rounds per configuration.`,
  '',
];
let differences = 0;
let total = 0;
for (const suite of suites) {
  const off = results[suite.name].off;
  const on = results[suite.name].on;
  const keys = [...new Set([...off.keys(), ...on.keys()])].sort();
  lines.push(`## ${suite.name}`, '', '| Test | Off | On | Same? |', '| --- | --- | --- | --- |');
  for (const key of keys) {
    total++;
    const a = describe(off.get(key) ?? []);
    const b = describe(on.get(key) ?? []);
    const same = a === b;
    if (!same) differences++;
    lines.push(`| ${key} | ${a} | ${b} | ${same ? 'yes' : '**no**'} |`);
  }
  lines.push('');
}
lines.push(`**${differences} of ${total} tests behave differently with RenderDocument on.**`, '');

fs.writeFileSync(path.join(lab, '.niddy', 'render-document.md'), lines.join('\n'));
console.log(`\n${lines.join('\n')}`);
console.log('Report written to .niddy/render-document.md');
process.exit(differences ? 1 : 0);
