// Compares each test's recorded files (.niddy/runs/<run>/*.json) with tests/expected.json.
//
//   node scripts/check.mjs [run]       check one run (default: snapshot)
//   node scripts/check.mjs --compare   every run found in .niddy/runs/, plus a comparison table
//
// A test passes when, in every recorded attempt, every mustTouch file was touched, every
// mustExecute file was executed, no mustNotTouch file was touched, and the recording wasn't
// flagged incomplete (unless `mustBeIncomplete` says the recording must be flagged, for coverage
// niddy can't read). Its attempts' statuses must match `attempts` (default: one attempt that
// passed), and each attempt's status, worker and earlier tests in the worker must match
// Playwright's own JSON report (.niddy/playwright/<run>.json).
// Also scans each checked run's records for source code, which niddy must never store, and checks
// that the home page's unmapped script (public/beacon.js, loaded with a key in its query) is listed
// without the key.
// Writes .niddy/report.md. Exits 1 if any checked run has a failure or holds source.

import fs from 'node:fs';
import path from 'node:path';
// The lab is niddy's own test bed, so it reaches into niddy's source rather than its public API.
import { scanForSource } from '../../../packages/niddy/src/privacy.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const expected = JSON.parse(fs.readFileSync(path.join(root, 'tests/expected.json'), 'utf8'));
const args = process.argv.slice(2);
const outRoot = path.join(root, '.niddy', 'runs');
const order = ['naive', 'keep-render-document', 'snapshot'];
const found = fs.existsSync(outRoot)
  ? fs.readdirSync(outRoot).filter((d) => fs.statSync(path.join(outRoot, d)).isDirectory())
  : [];
found.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
const modes = args.includes('--compare') ? found : [args.find((a) => !a.startsWith('-')) ?? 'snapshot'];

/** Every recorded attempt in a run, grouped by test title, oldest attempt first. */
function load(mode) {
  const dir = path.join(outRoot, mode);
  if (!fs.existsSync(dir)) return null;
  const byTitle = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    (byTitle[r.test.title] ??= []).push(r);
  }
  for (const attempts of Object.values(byTitle)) attempts.sort((a, b) => a.attempt.retry - b.attempt.retry);
  return byTitle;
}

/** Playwright's JSON report for a run: each attempt by test ID and retry, plus the shard. */
function loadPlaywrightReport(mode) {
  const file = path.join(root, '.niddy', 'playwright', `${mode}.json`);
  if (!fs.existsSync(file)) return null;
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  const results = report.suites
    .flatMap(specs)
    .flatMap((spec) => spec.tests.flatMap((t) => t.results.map((r) => ({ ...r, testId: spec.id, start: Date.parse(r.startTime) }))));
  const shard = report.config.shard ? { index: report.config.shard.current, total: report.config.shard.total } : null;
  return { results, shard };
}

function gradeCoverage(exp, rec) {
  const touched = new Set(rec.touched);
  const executed = new Set(rec.executed);
  const problems = [];
  const missing = exp.mustTouch.filter((f) => !touched.has(f));
  const notExecuted = exp.mustExecute.filter((f) => !executed.has(f) && touched.has(f));
  const unexpected = exp.mustNotTouch.filter((f) => touched.has(f));
  if (missing.length) problems.push(`missing: ${missing.join(', ')}`);
  if (notExecuted.length) problems.push(`loaded but no function seen running: ${notExecuted.join(', ')}`);
  if (unexpected.length) problems.push(`should not run: ${unexpected.join(', ')}`);
  if (exp.mustBeIncomplete) {
    if (!rec.incomplete) problems.push('should be flagged incomplete, but was not: coverage would be silently missing');
  } else {
    if (rec.incomplete) problems.push(`flagged incomplete: ${rec.errors?.join(' | ') || 'a page closed without a final snapshot'}`);
    else if (rec.errors?.length) problems.push(`errors: ${rec.errors.join(' | ')}`);
  }
  return problems;
}

/** Compares one attempt's status, worker, shard and earlier tests with Playwright's report. */
function gradeContext(rec, report) {
  if (!report) return ['no Playwright JSON report to check the attempt against'];
  const a = rec.attempt;
  const result = report.results.find((r) => r.testId === rec.test.id && r.retry === a.retry);
  if (!result) return [`Playwright reported no attempt with retry ${a.retry}`];
  const problems = [];
  if (a.status !== result.status) problems.push(`status ${a.status}, Playwright says ${result.status}`);
  if (a.worker !== result.workerIndex) problems.push(`worker ${a.worker}, Playwright says ${result.workerIndex}`);
  if (a.parallelIndex !== result.parallelIndex) problems.push(`parallelIndex ${a.parallelIndex}, Playwright says ${result.parallelIndex}`);
  if (JSON.stringify(a.shard) !== JSON.stringify(report.shard)) problems.push(`shard ${JSON.stringify(a.shard)}, Playwright says ${JSON.stringify(report.shard)}`);
  const earlier = report.results
    .filter((r) => r.workerIndex === result.workerIndex && r.start < result.start)
    .sort((x, y) => x.start - y.start)
    .map((r) => r.testId);
  if (JSON.stringify(a.earlierTestsInWorker) !== JSON.stringify(earlier)) {
    problems.push(`earlier tests in worker: recorded ${a.earlierTestsInWorker.length}, Playwright ran ${earlier.length} (or in another order)`);
  }
  return problems;
}

function grade(exp, attempts, report) {
  if (!attempts?.length) return { pass: false, problems: ['no recording'] };
  const problems = [];
  const expectedStatuses = exp.attempts ?? ['passed'];
  const statuses = attempts.map((r) => r.attempt.status);
  if (JSON.stringify(statuses) !== JSON.stringify(expectedStatuses)) {
    problems.push(`attempts recorded: ${statuses.join(', ')}; expected: ${expectedStatuses.join(', ')}`);
  }
  for (const rec of attempts) {
    const label = attempts.length > 1 ? `retry ${rec.attempt.retry}: ` : '';
    for (const p of [...gradeCoverage(exp, rec), ...gradeContext(rec, report)]) problems.push(label + p);
  }
  return { pass: problems.length === 0, problems };
}

const lines = ['# Coverage prototype results', ''];
const summary = {};
for (const mode of modes) {
  const recs = load(mode);
  const report = loadPlaywrightReport(mode);
  if (!recs) {
    console.log(`No results for run "${mode}" in .niddy/runs/.`);
    continue;
  }
  let passed = 0;
  const titles = Object.keys(expected).filter((t) => !t.startsWith('_'));
  lines.push(`## Run: ${mode}`, '', '| Test | Result | Attempts | Pages | Snapshots | Problems |', '| --- | --- | --- | --- | --- | --- |');
  console.log(`\n=== run: ${mode} ===`);
  for (const title of titles) {
    const attempts = recs[title];
    const g = grade(expected[title], attempts, report);
    if (g.pass) passed++;
    const problems = g.problems.join('; ') || '';
    const each = (key) => attempts?.map((r) => r[key]).join(' / ') ?? '-';
    lines.push(`| ${title} | ${g.pass ? 'PASS' : 'FAIL'} | ${attempts?.length ?? 0} | ${each('pagesRecorded')} | ${each('snapshots')} | ${problems} |`);
    console.log(`${g.pass ? 'PASS' : 'FAIL'}  ${title}${problems ? `\n      ${g.problems.join('\n      ')}` : ''}`);
  }
  summary[mode] = { passed, total: titles.length, byTitle: Object.fromEntries(titles.map((t) => [t, grade(expected[t], recs[t], report).pass])) };
  lines.push('', `**${passed} of ${titles.length} tests recorded as expected.**`, '');
  console.log(`--> ${passed} of ${titles.length} tests recorded as expected`);
}

const runs = Object.keys(summary);
if (runs.length > 1) {
  const titles = Object.keys(expected).filter((t) => !t.startsWith('_'));
  lines.push('## Comparison', '', `| Test | ${runs.join(' | ')} |`, `| --- | ${runs.map(() => '---').join(' | ')} |`);
  console.log('\n=== comparison ===');
  for (const t of titles) {
    lines.push(`| ${t} | ${runs.map((r) => (summary[r].byTitle[t] ? 'PASS' : 'FAIL')).join(' | ')} |`);
    console.log(`${runs.map((r) => (summary[r].byTitle[t] ? 'PASS' : 'FAIL').padEnd(6)).join('')}${t}`);
  }
  lines.push(`| **Total** | ${runs.map((r) => `${summary[r].passed}/${summary[r].total}`).join(' | ')} |`, '');
  console.log(`${runs.map((r) => `${summary[r].passed}/${summary[r].total}`.padEnd(6)).join('')}total  (${runs.join(', ')})`);
}

fs.mkdirSync(path.join(root, '.niddy'), { recursive: true });
fs.writeFileSync(path.join(root, '.niddy', 'report.md'), lines.join('\n') + '\n');
console.log(`\nReport written to .niddy/report.md`);

const anyFail = Object.values(summary).some((r) => r.passed < r.total);

const privacy = scanForSource(root, modes.map((m) => path.join(outRoot, m)), []);
if (privacy.leaks.length) {
  console.error(`\n--> Source code found, scanning ${privacy.records} record(s):\n    ${privacy.leaks.join('\n    ')}`);
} else {
  console.log(`--> No source code in ${privacy.records} record(s)`);
}
// The key in the beacon's URL must not reach a record, and the beacon must be listed, or the check
// proves nothing.
const KEY = 'lab-not-a-real-key';
let beaconListed = 0;
const keyLeaks = [];
for (const m of modes) {
  const dir = path.join(outRoot, m);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    if (text.includes(KEY)) keyLeaks.push(`${m}/${f}`);
    if ((JSON.parse(text).unmappedScripts ?? []).some((u) => u.endsWith('/beacon.js'))) beaconListed++;
  }
}
const urlFail = keyLeaks.length > 0 || beaconListed === 0;
if (keyLeaks.length) console.error(`--> A URL's query string reached ${keyLeaks.length} record(s):\n    ${keyLeaks.join('\n    ')}`);
else if (!beaconListed) console.error('--> No record lists /beacon.js as unmapped, so the query-string check found nothing to check');
else console.log(`--> ${beaconListed} record(s) list /beacon.js as unmapped, none with its query string`);
process.exit(privacy.leaks.length || urlFail ? 1 : args.includes('--compare') ? 0 : anyFail ? 1 : 0);
