// Fault injection: proof that selection is safe. For each fault in faults/ (a patch, with what it
// breaks written above the diff):
//
//   1. The baseline: the storefront at HEAD builds and its whole suite passes. Its run is saved
//      as HEAD's map. (Once, before the first fault.)
//   2. The fault's patch is applied.
//   3. The storefront is built and the whole suite runs; the tests that fail caught the fault.
//   4. `niddy select --base HEAD` picks tests for the patch.
//   5. Every test that caught the fault must be among them.
//
// A fault no test catches is logged as undetectable and not counted; one that breaks the build
// is caught before any test runs. The harness checks itself too: with one of the tests that
// caught a fault taken out of niddy's selection, its verdict must turn into a miss.
//
// Everything runs in a throwaway clone of this repo at HEAD, so the working tree is never
// touched. Next.js won't build from a node_modules linked in from outside the clone, so the
// clone gets a copy-on-write (macOS) or hard-linked (Linux) copy of this repo's.
//
//   node scripts/faults.mjs [<fault name>...]   (default: every fault in faults/)
//
// Exits 1 if the baseline fails or any fault was missed. The results are printed as a table and
// written to .niddy/faults/results.json.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { head, root, top } from './pull-requests.mjs';

const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const project = path.relative(top, root);
const faultsDir = path.join(root, 'faults');

const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const faults = fs
  .readdirSync(faultsDir)
  .filter((f) => f.endsWith('.patch'))
  .map((f) => f.slice(0, -'.patch'.length))
  .filter((name) => names.length === 0 || names.includes(name))
  .sort()
  .map((name) => {
    const text = fs.readFileSync(path.join(faultsDir, `${name}.patch`), 'utf8');
    const intro = text.slice(0, text.indexOf('diff --git')).trim().split('\n');
    return { name, file: path.join(faultsDir, `${name}.patch`), what: intro[0] ?? '', area: intro.find((l) => l.startsWith('Area: '))?.slice(6) ?? '' };
  });
for (const n of names) if (!faults.some((f) => f.name === n)) throw new Error(`No fault named "${n}" in ${path.relative(process.cwd(), faultsDir)}.`);
if (faults.length === 0) throw new Error('No faults to run.');

// A real pull request's title and labels mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && !k.startsWith('NIDDY_PR_')));
// CI=1 makes Playwright start its own server rather than reuse one already on the port, which
// could be serving some other build.
const env = { ...quietEnv, NEXT_TELEMETRY_DISABLED: '1', CI: '1' };

/**
 * A verdict from the tests a full run failed and the test IDs niddy selected (or 'all'). The
 * self-check below also calls it with a doctored selection.
 */
function judge(caught, selected) {
  if (caught.length === 0) return { result: 'undetectable', missed: [] };
  const missed = selected === 'all' ? [] : caught.filter((t) => !selected.has(t.id));
  return { result: missed.length ? 'missed' : 'selected', missed };
}

/** The tests a Playwright JSON report says failed, with the IDs niddy's records use. */
function failedTests(reportFile, app) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  return report.suites
    .flatMap(specs)
    .filter((spec) => spec.tests.some((t) => t.status === 'unexpected'))
    .map((spec) => ({ id: spec.id, file: path.relative(app, path.join(report.config.rootDir, spec.file)).split(path.sep).join('/'), title: spec.title }));
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Runs a command in the clone's storefront, quietly, and gives its exit code and output. */
function run(app, command, args, extraEnv = {}) {
  const result = spawnSync(command, args, { cwd: app, encoding: 'utf8', env: { ...env, ...extraEnv }, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status ?? 1, output: `${result.stdout}\n${result.stderr}` };
}

/** Builds the storefront and runs its whole suite under a run name; gives what failed. */
function buildAndTest(app, runName) {
  const build = run(app, 'npx', ['next', 'build']);
  if (build.status !== 0) return { built: false, output: build.output };
  const test = run(app, 'npx', ['playwright', 'test'], { NIDDY_RUN: runName });
  const reportFile = path.join(app, '.niddy', 'playwright', `${runName}.json`);
  if (!fs.existsSync(reportFile)) return { built: true, ran: false, output: test.output };
  return { built: true, ran: true, status: test.status, failed: failedTests(reportFile, app), output: test.output };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-faults-'));
const results = [];
let selfCheck = null;
try {
  const clone = path.join(tmp, 'repo');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  const copy = process.platform === 'darwin' ? ['-cR'] : process.platform === 'linux' ? ['-al'] : ['-R'];
  execFileSync('cp', [...copy, path.join(top, 'node_modules'), path.join(clone, 'node_modules')]);
  const app = path.join(clone, project);

  // 1. The baseline.
  console.log(`Baseline: building the storefront at ${head.slice(0, 12)} and running its whole suite…`);
  const baseline = buildAndTest(app, 'baseline');
  if (!baseline.built || !baseline.ran || baseline.status !== 0 || baseline.failed.length) {
    console.error(baseline.output.split('\n').slice(-40).join('\n'));
    throw new Error('The baseline must build and pass before any fault can prove anything. See the output above.');
  }
  execFileSync(process.execPath, [niddy, 'record', '--run', 'baseline', '--commit', head], { cwd: app, env });

  for (const fault of faults) {
    // 2. A clean HEAD, then the patch. Ignored files (.next, .niddy) stay: the map is in .niddy.
    execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
    execFileSync('git', ['-C', clone, 'clean', '-qfd', '--', project]);
    execFileSync('git', ['-C', clone, 'apply', fault.file]);
    console.log(`\n${fault.name}: ${fault.what}`);

    // 3. The whole suite, on the faulty build.
    const full = buildAndTest(app, 'fault');
    if (!full.built) {
      results.push({ ...fault, result: 'caught by the build', caught: [], selected: null, missed: [] });
      console.log('  The build fails, so no test runs on it.');
      continue;
    }
    if (!full.ran) throw new Error(`${fault.name}: Playwright didn't write a report.\n${full.output.split('\n').slice(-40).join('\n')}`);

    // 4. Selection, for the patch.
    const answer = JSON.parse(execFileSync(process.execPath, [niddy, 'select', '--base', head, '--json'], { cwd: app, encoding: 'utf8', env }));
    let selected = 'all';
    if (!answer.runAll.length) {
      const files = new Set(answer.files.map((f) => f.file));
      selected = new Set(answer.tests.map((t) => t.id));
      // A whole file runs every test in it: the ones that failed included.
      for (const t of full.failed) if (files.has(t.file)) selected.add(t.id);
    }

    // 5. The verdict.
    const verdict = judge(full.failed, selected);
    results.push({
      ...fault,
      ...verdict,
      caught: full.failed,
      selected: selected === 'all' ? 'all' : `${plural(answer.tests.length, 'test')}, ${plural(answer.files.length, 'whole file')}`,
      runAll: answer.runAll.map((r) => r.rule),
    });
    console.log(`  ${full.failed.length} test(s) failed; niddy ${selected === 'all' ? `runs everything (${answer.runAll.map((r) => r.rule).join(', ')})` : `selected ${answer.tests.length} test(s) and ${answer.files.length} whole file(s)`}: ${verdict.result}.`);
    for (const t of verdict.missed) console.log(`  MISSED: ${t.file} › ${t.title}`);

    // The harness checks itself once: drop a test that caught the fault from the selection.
    if (!selfCheck && selected !== 'all' && full.failed.length) {
      const doctored = new Set(selected);
      doctored.delete(full.failed[0].id);
      selfCheck = judge(full.failed, doctored).result === 'missed';
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const counted = results.filter((r) => r.result === 'selected' || r.result === 'missed');
const missed = results.filter((r) => r.result === 'missed');
console.log('\n| Fault | Area | Tests that caught it | niddy selected | Result |\n|---|---|---|---|---|');
for (const r of results) {
  console.log(`| ${r.name} | ${r.area} | ${r.caught.length} | ${r.selected === null ? '–' : r.selected === 'all' ? `everything (${r.runAll.join(', ')})` : r.selected} | ${r.result} |`);
}
console.log(`\n${counted.length - missed.length} of ${counted.length} counted faults had every catching test selected; ${results.length - counted.length} not counted (undetectable or caught by the build).`);
if (selfCheck === null) console.log('The harness could not check itself: no fault was caught by a selection smaller than everything.');
else console.log(selfCheck ? 'Self-check: with a catching test taken out of the selection, the harness reports a miss.' : 'Self-check FAILED: a doctored selection was not reported as a miss.');

fs.mkdirSync(path.join(root, '.niddy', 'faults'), { recursive: true });
fs.writeFileSync(path.join(root, '.niddy', 'faults', 'results.json'), JSON.stringify({ commit: head, results }, null, 2));
if (missed.length || selfCheck === false) process.exit(1);
