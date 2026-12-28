// niddy's performance budget: what it costs on the storefront, the site and the coverage lab.
//
//   node scripts/budget.mjs [runs] [app...] [--readme | --check-readme]
//
// Default 5 runs each way; apps: shop site lab. --readme rewrites the README's Performance table
// (between <!-- budget --> and <!-- /budget -->) from this run; it needs every app.
// --check-readme fails if the table's attempts per run, the one row that doesn't depend on the
// machine, differ from this run's, so a suite that grows can't leave the README behind.
//
// For each app:
//   1. Overhead. Builds the app, runs the suite once to warm up, then `runs` times with recording
//      off and on, alternating. Off is NIDDY_MODE=off: the same fixture and launch arguments,
//      returning before it records anything. Wall time and summed test time come from Playwright's
//      JSON report.
//   2. Map. `niddy record` on the last recorded run: how long it takes, and the map's size.
//   3. Ledger. In a throwaway clone of HEAD, the map is saved as HEAD's and one source file is
//      changed, as a pull request would. `niddy audit` adds the recorded run to a new ledger: the
//      size of one line. Then the clone gets a ledger of 1,000 such lines, chained, as a busy
//      repository would have after a year.
//   4. Selection. `niddy select --base HEAD --timings` in the clone, writing both reports, `runs`
//      times. Selection time is niddy's total, from the process starting to the selection and
//      reports being done, before anything runs. Map lookup, ledger and report time are its steps.
//
// Writes .niddy/budget.md and exits 1 if any app misses a target or --check-readme finds the
// README out of date.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
// The budget script is niddy's own, so it reaches into niddy's source for the ledger's hashing.
import { lineHash } from '../packages/niddy/src/audit.ts';

const top = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const args = process.argv.slice(2);
const runs = Number(args.find((a) => /^\d+$/.test(a)) ?? 5);
// The ledger select reads: about a year of pull requests and merges on a busy repository.
const LEDGER_LINES = 1000;
const shell = process.platform === 'win32';

/** Each app, how it's built, and the file a typical pull request changes. */
const APPS = {
  shop: { name: 'The storefront', dir: 'apps/shop', build: ['next', 'build'], change: 'src/components/add-to-cart.tsx' },
  site: { name: 'The site', dir: 'apps/site', build: ['vite', 'build'], change: 'src/docs.ts' },
  // The lab is the recorder's worst cases on purpose, so its overhead is shown, not held to the
  // target: one test waits out the 5 s timeout for a service worker the browser stopped.
  lab: { name: 'The coverage lab', dir: 'apps/coverage-lab', build: ['vite', 'build'], change: 'src/pages/cart.ts', overheadShownOnly: true },
};
const writeReadme = args.includes('--readme');
const checkReadme = args.includes('--check-readme');
for (const a of args) if (a.startsWith('--') && a !== '--readme' && a !== '--check-readme') throw new Error(`Unknown option ${a}.`);
const chosen = args.filter((a) => !/^\d+$/.test(a) && !a.startsWith('--'));
if (writeReadme && chosen.length) throw new Error('--readme rewrites the whole table, so it measures every app: leave the app names out.');
for (const a of chosen) if (!APPS[a]) throw new Error(`No app called ${a}: pick from ${Object.keys(APPS).join(', ')}.`);

// CI's runners have 4 shared CPUs: on GitHub's, the storefront first measured +11.3% (10 runs each
// way, every run with recording on slower than every run with it off) where an Apple M4 measured
// +9.7%. So CI holds overhead to its own target, still far below the first recorder's +46%.
const onCI = Boolean(process.env.CI);
const OVERHEAD = { local: 0.1, ci: 0.15 };

/** The budget. Overhead and selection time are the design's starting points; the rest are set from the first measurements. */
const TARGETS = {
  overhead: onCI ? OVERHEAD.ci : OVERHEAD.local,
  selectMs: 5000,
  lookupMs: 250,
  reportMs: 100,
  mapBytes: 256 * 1024,
};

// Pull request settings from the environment mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && k !== 'CI' && !k.startsWith('NIDDY_')));

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const ms = (n) => (n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`);
const kb = (n) => `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

function run(cmd, argv, opts) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', shell, maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) {
    console.log(r.stdout, r.stderr);
    throw new Error(`${cmd} ${argv.join(' ')} failed in ${opts.cwd}`);
  }
  return r;
}

/** One full run of an app's suite; Playwright's wall time and summed test time, in ms. */
function suite(app, mode, scratch) {
  const out = path.join(scratch, `${app}-${mode}.json`);
  const env = { ...quietEnv, NIDDY_MODE: mode === 'off' ? 'off' : 'snapshot', NIDDY_RUN: `budget-${mode}`, PLAYWRIGHT_JSON_OUTPUT_FILE: out };
  run('npx', ['playwright', 'test', '--reporter=json'], { cwd: path.join(top, APPS[app].dir), env });
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  const specs = (s) => [...(s.specs ?? []), ...(s.suites ?? []).flatMap(specs)];
  const tests = report.suites.flatMap(specs).flatMap((s) => s.tests.map((t) => ({ key: `${t.projectName} › ${s.file} › ${s.title}`, results: t.results })));
  const results = tests.flatMap((t) => t.results);
  const perTest = Object.fromEntries(tests.map((t) => [t.key, t.results.reduce((sum, r) => sum + r.duration, 0)]));
  return { wall: report.stats.duration, tests: results.reduce((sum, r) => sum + r.duration, 0), attempts: results.length, perTest };
}

function measure(app, scratch) {
  const { dir, build, change } = APPS[app];
  const cwd = path.join(top, dir);
  console.log(`\n${APPS[app].name}: building`);
  run('npx', build, { cwd, env: quietEnv });

  // 1. Overhead.
  suite(app, 'off', scratch);
  const samples = { off: [], on: [] };
  for (let i = 1; i <= runs; i++) {
    for (const mode of ['off', 'on']) {
      const m = suite(app, mode, scratch);
      samples[mode].push(m);
      console.log(`  run ${i}, recording ${mode}: wall ${ms(m.wall)}, tests ${ms(m.tests)} (${m.attempts} attempts)`);
    }
  }
  const overhead = (key) => median(samples.on.map((m) => m[key])) / median(samples.off.map((m) => m[key])) - 1;
  // What recording adds to one test: each test's median time on less its median time off.
  const added = Object.keys(samples.on[0].perTest).map((k) => median(samples.on.map((m) => m.perTest[k])) - median(samples.off.map((m) => m.perTest[k] ?? 0)));

  // 2. The map, from the last recorded run, saved in a clone of HEAD as HEAD's.
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: top, encoding: 'utf8' }).trim();
  const clone = path.join(scratch, `${app}-repo`);
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  fs.symlinkSync(path.join(top, 'node_modules'), path.join(clone, 'node_modules'), 'dir');
  fs.appendFileSync(path.join(clone, '.git', 'info', 'exclude'), '/node_modules\n');
  const appClone = path.join(clone, dir);
  const mapFile = path.join(appClone, '.niddy', 'maps', `${head}.json.gz`);
  const recordStart = performance.now();
  run(process.execPath, [niddy, 'record', '--run', 'budget-on', '--commit', head, '--out', mapFile], { cwd, env: quietEnv });
  const recordMs = performance.now() - recordStart;
  const mapBytes = fs.statSync(mapFile).size;
  const mapJsonBytes = zlib.gunzipSync(fs.readFileSync(mapFile)).length;

  // 3. One ledger line: the recorded run, audited against a change to one source file. Then a
  // ledger of LEDGER_LINES copies of it, chained, for select to read.
  fs.appendFileSync(path.join(appClone, change), '\n// A change, as a pull request would make.\n');
  fs.cpSync(path.join(cwd, '.niddy', 'runs', 'budget-on'), path.join(appClone, '.niddy', 'runs', 'budget-on'), { recursive: true });
  const oneLine = path.join(scratch, `${app}-ledger.jsonl`);
  run(process.execPath, [niddy, 'audit', '--base', 'HEAD', '--run', 'budget-on', '--ledger', oneLine], { cwd: appClone, env: quietEnv });
  const ledgerLineBytes = fs.statSync(oneLine).size;
  const entry = JSON.parse(fs.readFileSync(oneLine, 'utf8'));
  const chained = [];
  for (let i = 0; i < LEDGER_LINES; i++) chained.push(JSON.stringify({ ...entry, pullRequest: i % 3 ? i : null, prev: i ? lineHash(chained[i - 1]) : null }));
  fs.mkdirSync(path.join(appClone, '.niddy', 'audit'), { recursive: true });
  fs.writeFileSync(path.join(appClone, '.niddy', 'audit', 'ledger.jsonl'), `${chained.join('\n')}\n`);

  // 4. Selection, against the same change.
  const reports = path.join(scratch, `${app}-reports`);
  const selects = [];
  let selected = '';
  for (let i = 0; i < runs; i++) {
    const r = run(process.execPath, [niddy, 'select', '--base', 'HEAD', '--mode', 'selective', '--timings', '--report', path.join(reports, 'r.md'), '--report', path.join(reports, 'r.html')], { cwd: appClone, env: quietEnv });
    const line = /niddy select: took (\d+) ms: (.*)\./.exec(r.stderr);
    if (!line) throw new Error(`No timings from niddy select:\n${r.stderr}`);
    const steps = Object.fromEntries(line[2].split(', ').map((s) => /^(.+) (\d+) ms$/.exec(s)).map((m) => [m[1], Number(m[2])]));
    selects.push({ total: Number(line[1]), steps });
    selected = r.stdout.split('\n').find((l) => /tests? selected|Run every test/.test(l))?.replace(/\.$/, '') ?? '';
  }
  const step = (name) => median(selects.map((s) => s.steps[name] ?? 0));

  return {
    app,
    attempts: samples.on[0].attempts,
    wall: { off: median(samples.off.map((m) => m.wall)), on: median(samples.on.map((m) => m.wall)), overhead: overhead('wall') },
    addedPerTest: median(added),
    tests: { off: median(samples.off.map((m) => m.tests)), on: median(samples.on.map((m) => m.tests)), overhead: overhead('tests') },
    recordMs,
    mapBytes,
    mapJsonBytes,
    selectMs: median(selects.map((s) => s.total)),
    lookupMs: step('map lookup'),
    listMs: step('suite structure'),
    reportMs: step('report'),
    ledgerMs: step('ledger'),
    steps: Object.keys(selects[0].steps).map((name) => [name, step(name)]),
    selected,
    ledgerLineBytes,
  };
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-budget-'));
const results = [];
try {
  for (const app of chosen.length ? chosen : Object.keys(APPS)) results.push(measure(app, scratch));
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

const misses = [];
const check = (r, value, target, label) => {
  if (value > target) misses.push(`${APPS[r.app].name}: ${label}`);
  return value <= target ? '' : ' ✗';
};
const chrome = execFileSync(process.execPath, ['-e', "import('@playwright/test').then(async ({ chromium }) => { const b = await chromium.launch(); console.log(b.version()); await b.close(); })"], { cwd: top, encoding: 'utf8' }).trim();
const cols = results.map((r) => APPS[r.app].name.replace(/^The /, ''));
const row = (label, cells) => `| ${label} | ${cells.join(' | ')} |`;
const lines = [
  '# niddy performance budget',
  '',
  `${runs} ${runs === 1 ? 'run' : 'runs'} each way per app, alternating, after one warm-up; medians. Chrome ${chrome}, Node ${process.version}, ${os.type()} ${os.release()} (${os.arch()}), ${os.cpus().length} CPUs.`,
  '',
  row('Measure', [...cols, 'Target']),
  row('---', [...cols.map(() => '---'), '---']),
  row('Attempts per run', results.map((r) => String(r.attempts)).concat('')),
  row('Suite wall time, recording off → on', results.map((r) => `${ms(r.wall.off)} → ${ms(r.wall.on)}`).concat('')),
  row('Recording overhead, suite wall time', results.map((r) => `${pct(r.wall.overhead)}${APPS[r.app].overheadShownOnly ? ' (shown only)' : check(r, r.wall.overhead, TARGETS.overhead, 'overhead')}`).concat(`under ${pct(TARGETS.overhead).slice(1)}`)),
  row('Recording overhead, summed test time', results.map((r) => pct(r.tests.overhead)).concat('')),
  row('Added to a test, median', results.map((r) => ms(r.addedPerTest)).concat('')),
  row('`niddy record`', results.map((r) => ms(r.recordMs)).concat('')),
  row('Map size per commit, gzipped (JSON)', results.map((r) => `${kb(r.mapBytes)}${check(r, r.mapBytes, TARGETS.mapBytes, 'map size')} (${kb(r.mapJsonBytes)})`).concat(`under ${kb(TARGETS.mapBytes)}`)),
  row('Maps on the data branch at `keep-maps` 200', results.map((r) => `${(r.mapBytes * 200 / 1024 / 1024).toFixed(1)} MB`).concat('')),
  row('One ledger line (one audit)', results.map((r) => kb(r.ledgerLineBytes)).concat('')),
  row('Selection time (`niddy select`)', results.map((r) => `${ms(r.selectMs)}${check(r, r.selectMs, TARGETS.selectMs, 'selection time')}`).concat(`under ${ms(TARGETS.selectMs)}`)),
  row('of which Playwright\'s test list', results.map((r) => ms(r.listMs)).concat('')),
  row('Map lookup', results.map((r) => `${ms(r.lookupMs)}${check(r, r.lookupMs, TARGETS.lookupMs, 'map lookup')}`).concat(`under ${ms(TARGETS.lookupMs)}`)),
  row('Reading the ledger', results.map((r) => ms(r.ledgerMs)).concat('')),
  row('Report time (the audit\'s numbers, Markdown and HTML)', results.map((r) => `${ms(r.reportMs)}${check(r, r.reportMs, TARGETS.reportMs, 'report time')}`).concat(`under ${ms(TARGETS.reportMs)}`)),
  '',
  'Selection, step by step (medians):',
  '',
  ...results.map((r) => `- ${APPS[r.app].name}, changing \`${APPS[r.app].change}\` (${r.selected}): ${r.steps.map(([n, v]) => `${n} ${ms(v)}`).join(', ')}.`),
  '',
  misses.length ? `Over budget: ${misses.join('; ')}.` : 'Every app is within budget.',
  '',
];
fs.mkdirSync(path.join(top, '.niddy'), { recursive: true });
fs.writeFileSync(path.join(top, '.niddy', 'budget.md'), lines.join('\n'));
console.log(`\n${lines.join('\n')}`);
console.log('Written to .niddy/budget.md');

// The README's table: fewer rows than budget.md, one column per app, and the machine it ran on.
const readmeFile = path.join(top, 'README.md');
const readme = fs.readFileSync(readmeFile, 'utf8');
const block = /(<!-- budget -->\n)([\s\S]*?)(<!-- \/budget -->)/;
if (!block.test(readme)) throw new Error('README.md has no <!-- budget --> … <!-- /budget --> block.');
const README_APPS = ['shop', 'site', 'lab'];
const readmeCols = { shop: 'Storefront', site: 'Site', lab: 'Coverage lab' };
const stale = [];
if (checkReadme) {
  const cells = /^\| Attempts per run \|(.*)\|$/m.exec(readme.match(block)[2])?.[1].split('|').map((c) => c.trim());
  if (!cells) throw new Error("README.md's budget table has no Attempts per run row.");
  for (const r of results) {
    const said = cells[README_APPS.indexOf(r.app)];
    if (said !== String(r.attempts)) stale.push(`${readmeCols[r.app]}: the README says ${said} attempts per run, this run had ${r.attempts}`);
  }
  console.log(stale.length ? `\nThe README's Performance table is out of date. ${stale.join('; ')}. Run \`npm run budget -- --readme\` and commit the table.` : "\nThe README's attempts per run match this run.");
}
if (writeReadme) {
  const by = Object.fromEntries(results.map((r) => [r.app, r]));
  const cell = (fn) => README_APPS.map((a) => fn(by[a]));
  const mark = (value, target) => (value <= target ? '' : ' ✗');
  const cpu = os.cpus()[0]?.model.trim() ?? 'unknown CPU';
  const table = [
    `Medians of ${runs} runs each way, on ${cpu} (${os.cpus().length} CPUs, ${{ Darwin: 'macOS', Windows_NT: 'Windows' }[os.type()] ?? os.type()}), Chrome ${chrome.split('.')[0]}, Node ${process.versions.node.split('.')[0]}:`,
    '',
    `| Measure | ${README_APPS.map((a) => readmeCols[a]).join(' | ')} | Target |`,
    '|---|---|---|---|---|',
    row('Attempts per run', cell((r) => String(r.attempts)).concat('')),
    row('Recording overhead, suite wall time', cell((r) => `${pct(r.wall.overhead)} (${(r.wall.off / 1000).toFixed(2)} → ${ms(r.wall.on)})${APPS[r.app].overheadShownOnly ? '*' : mark(r.wall.overhead, TARGETS.overhead)}`).concat(`under ${Math.round(OVERHEAD.local * 100)}%, ${Math.round(OVERHEAD.ci * 100)}% in CI`)),
    row('Added to a test, median', cell((r) => ms(r.addedPerTest)).concat('')),
    row('Selection time (`niddy select`, start to finish)', cell((r) => `${ms(r.selectMs)}${mark(r.selectMs, TARGETS.selectMs)}`).concat(`under ${ms(TARGETS.selectMs)}`)),
    row("of which Playwright's test list", cell((r) => ms(r.listMs)).concat('')),
    row('Map lookup', cell((r) => `${ms(r.lookupMs)}${mark(r.lookupMs, TARGETS.lookupMs)}`).concat(`under ${ms(TARGETS.lookupMs)}`)),
    row(`Reading a ${LEDGER_LINES.toLocaleString('en-US')}-audit ledger`, cell((r) => ms(r.ledgerMs)).concat('')),
    row('Report time (Markdown and HTML)', cell((r) => `${ms(r.reportMs)}${mark(r.reportMs, TARGETS.reportMs)}`).concat(`under ${ms(TARGETS.reportMs)}`)),
    row('Map size per commit, gzipped', cell((r) => `${kb(r.mapBytes)}${mark(r.mapBytes, TARGETS.mapBytes)}`).concat(`under ${kb(TARGETS.mapBytes)}`)),
    row('Maps on `niddy-data` at `keep-maps` 200', cell((r) => `${(r.mapBytes * 200 / 1024 / 1024).toFixed(1)} MB`).concat('')),
    row('One ledger line', cell((r) => kb(r.ledgerLineBytes)).concat('')),
    row('`niddy record`', cell((r) => ms(r.recordMs)).concat('')),
    '',
    "<sub>*The coverage lab is the recorder's worst cases on purpose, so it isn't held to the target. One test waits out a 5 s timeout for a service worker the browser stopped.</sub>",
    '',
  ].join('\n');
  fs.writeFileSync(readmeFile, readme.replace(block, (_, open, _old, close) => `${open}${table}${close}`));
  console.log("Rewrote the README's Performance table.");
}
process.exitCode = misses.length || stale.length ? 1 : 0;
