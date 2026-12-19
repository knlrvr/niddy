// Checks the storefront's recordings (.niddy/runs/<run>/*.json):
//   - every attempt in Playwright's own report (.niddy/playwright/<run>.json) has a record,
//     complete, without errors, and with at least one source file (every page runs the header's
//     cart badge, so an empty record means the mapping failed);
//   - every test listed in tests/expected.json touched its mustTouch files, executed its
//     mustExecute files, and touched none of its mustNotTouch files.
//
//   node scripts/check.mjs [run]   (default: snapshot)
//
// Writes .niddy/report.md. Exits 1 on any problem.

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const run = process.argv[2] ?? 'snapshot';
const expected = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'expected.json'), 'utf8'));
const runDir = path.join(root, '.niddy', 'runs', run);
const reportFile = path.join(root, '.niddy', 'playwright', `${run}.json`);
if (!fs.existsSync(runDir) || !fs.existsSync(reportFile)) {
  console.log(`No recordings or Playwright report for run "${run}". Run the suite first.`);
  process.exit(1);
}

const records = fs
  .readdirSync(runDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
const recordFor = (testId, retry) => records.find((r) => r.test.id === testId && r.attempt.retry === retry);

const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
const attempts = report.suites
  .flatMap(specs)
  .flatMap((spec) => spec.tests.flatMap((t) => t.results.map((r) => ({ id: spec.id, title: spec.title, retry: r.retry }))));

const lines = [`# Storefront recordings (${run})`, '', '| Test | Result | Problems |', '| --- | --- | --- |'];
let failures = 0;
for (const a of attempts) {
  const rec = recordFor(a.id, a.retry);
  const problems = [];
  if (!rec) problems.push('no recording');
  else {
    if (rec.incomplete) problems.push(`flagged incomplete: ${rec.errors.join(' | ') || 'a page closed without a final snapshot'}`);
    else if (rec.errors.length) problems.push(`errors: ${rec.errors.join(' | ')}`);
    if (rec.touched.length === 0) problems.push(`no source files recorded (unmapped: ${rec.unmappedScripts.length} scripts)`);
    const exp = expected[a.title];
    if (exp) {
      const touched = new Set(rec.touched);
      const executed = new Set(rec.executed);
      const missing = exp.mustTouch.filter((f) => !touched.has(f));
      const notExecuted = exp.mustExecute.filter((f) => touched.has(f) && !executed.has(f));
      const unexpected = exp.mustNotTouch.filter((f) => touched.has(f));
      if (missing.length) problems.push(`missing: ${missing.join(', ')}`);
      if (notExecuted.length) problems.push(`loaded but no function seen running: ${notExecuted.join(', ')}`);
      if (unexpected.length) problems.push(`should not run: ${unexpected.join(', ')}`);
    }
  }
  if (problems.length) failures++;
  const label = `${a.title}${a.retry ? ` (retry ${a.retry})` : ''}${expected[a.title] ? '' : ' (recorded only)'}`;
  lines.push(`| ${label} | ${problems.length ? 'FAIL' : 'PASS'} | ${problems.join('; ')} |`);
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${label}${problems.length ? `\n      ${problems.join('\n      ')}` : ''}`);
}

const checked = attempts.filter((a) => expected[a.title]).length;
const listedButNotRun = Object.keys(expected).filter((t) => !t.startsWith('_') && !attempts.some((a) => a.title === t));
for (const t of listedButNotRun) {
  failures++;
  console.log(`FAIL  ${t}\n      listed in expected.json, but Playwright didn't run it`);
}
const summary = `${attempts.length - failures} of ${attempts.length} attempts recorded as expected (${checked} checked against expected.json)`;
lines.push('', `**${summary}.**`, '');
fs.writeFileSync(path.join(root, '.niddy', 'report.md'), lines.join('\n'));
console.log(`--> ${summary}`);
process.exit(failures ? 1 : 0);
