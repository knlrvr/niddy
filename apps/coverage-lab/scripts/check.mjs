// Compares each test's recorded files (.niddy/runs/<run>/*.json) with tests/expected.json.
//
//   node scripts/check.mjs [run]       check one run (default: snapshot)
//   node scripts/check.mjs --compare   every run found in .niddy/runs/, plus a comparison table
//
// A test passes when every mustTouch file was touched, every mustExecute file was executed,
// no mustNotTouch file was touched, and the recording wasn't flagged incomplete.
// Writes .niddy/report.md. Exits 1 if any checked run has a failure.

import fs from 'node:fs';
import path from 'node:path';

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

function load(mode) {
  const dir = path.join(outRoot, mode);
  if (!fs.existsSync(dir)) return null;
  const byTitle = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    byTitle[r.test.title] = r;
  }
  return byTitle;
}

function grade(exp, rec) {
  if (!rec) return { pass: false, problems: ['no recording'] };
  const touched = new Set(rec.touched);
  const executed = new Set(rec.executed);
  const problems = [];
  const missing = exp.mustTouch.filter((f) => !touched.has(f));
  const notExecuted = exp.mustExecute.filter((f) => !executed.has(f) && touched.has(f));
  const unexpected = exp.mustNotTouch.filter((f) => touched.has(f));
  if (missing.length) problems.push(`missing: ${missing.join(', ')}`);
  if (notExecuted.length) problems.push(`loaded but no function seen running: ${notExecuted.join(', ')}`);
  if (unexpected.length) problems.push(`should not run: ${unexpected.join(', ')}`);
  if (rec.incomplete) problems.push('flagged incomplete (a page closed without a final snapshot)');
  if (rec.errors?.length) problems.push(`errors: ${rec.errors.join(' | ')}`);
  return { pass: problems.length === 0, problems, missing };
}

const lines = ['# Coverage prototype results', ''];
const summary = {};
for (const mode of modes) {
  const recs = load(mode);
  if (!recs) {
    console.log(`No results for run "${mode}" in .niddy/runs/.`);
    continue;
  }
  let passed = 0;
  const titles = Object.keys(expected).filter((t) => !t.startsWith('_'));
  lines.push(`## Run: ${mode}`, '', '| Test | Result | Pages | Snapshots | Problems |', '| --- | --- | --- | --- | --- |');
  console.log(`\n=== run: ${mode} ===`);
  for (const title of titles) {
    const rec = recs[title];
    const g = grade(expected[title], rec);
    if (g.pass) passed++;
    const problems = g.problems.join('; ') || '';
    lines.push(`| ${title} | ${g.pass ? 'PASS' : 'FAIL'} | ${rec?.pagesRecorded ?? '-'} | ${rec?.snapshots ?? '-'} | ${problems} |`);
    console.log(`${g.pass ? 'PASS' : 'FAIL'}  ${title}${problems ? `\n      ${g.problems.join('\n      ')}` : ''}`);
  }
  summary[mode] = { passed, total: titles.length, byTitle: Object.fromEntries(titles.map((t) => [t, grade(expected[t], recs[t]).pass])) };
  lines.push('', `**${passed} of ${titles.length} tests recorded completely.**`, '');
  console.log(`--> ${passed} of ${titles.length} tests recorded completely`);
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
process.exit(args.includes('--compare') ? 0 : anyFail ? 1 : 0);
