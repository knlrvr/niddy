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
// Each verdict also says how many tests niddy would have run: a fault caught because niddy ran
// the whole suite (a safety rule, or a selection as big as the suite) proves less than one caught
// by a selection narrower than the suite, so the summary counts those apart.
//
// A fault no test catches is logged as undetectable and not counted: it's a gap in the
// storefront's suite, not in selection. One that breaks the build,
// or keeps the server from starting, is caught before any test runs, by any selection that runs
// a test at all. Any other run that stops short of the whole suite (a port already in use, say)
// stops the harness, as it would otherwise read as undetectable. The harness checks itself too: with one of the tests that
// caught a fault taken out of niddy's selection, its verdict must turn into a miss.
//
// Everything runs in a throwaway clone of this repo at HEAD, so the working tree is never
// touched. Next.js won't build from a node_modules linked in from outside the clone, so the
// clone gets a copy-on-write (macOS) or hard-linked (Linux) copy of this repo's.
//
//   node scripts/faults.mjs [<fault name>...] [--write]   (default: every fault in faults/)
//
// Exits 1 if the baseline fails, a patch no longer applies, or any fault was missed. The results
// are printed as a table and written to .niddy/faults/results.json; with --write, the table is
// also written to faults/RESULTS.md, the copy kept in the repo.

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

/**
 * What a Playwright JSON report says: the tests that failed, with the IDs niddy's records use,
 * how many tests it accounts for, and any errors outside a test (such as a server that couldn't
 * start), which leave no failed test behind.
 */
function readReport(reportFile, app) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  const { expected, unexpected, flaky, skipped } = report.stats;
  const failed = report.suites
    .flatMap(specs)
    .filter((spec) => spec.tests.some((t) => t.status === 'unexpected'))
    // Real paths on both sides: the temp folder can be reached through a symlink (/var and
    // /private/var on macOS), and Playwright reports the resolved one.
    .map((spec) => ({
      id: spec.id,
      file: path.relative(fs.realpathSync(app), path.join(fs.realpathSync(report.config.rootDir), spec.file)).split(path.sep).join('/'),
      title: spec.title,
    }));
  // Every test's ID by file, for counting what a whole-file selection runs.
  const byFile = new Map();
  for (const spec of report.suites.flatMap(specs)) {
    const file = path.relative(fs.realpathSync(app), path.join(fs.realpathSync(report.config.rootDir), spec.file)).split(path.sep).join('/');
    byFile.set(file, [...(byFile.get(file) ?? []), spec.id]);
  }
  return { failed, byFile, tests: expected + unexpected + flaky + skipped, errors: (report.errors ?? []).map((e) => e.message.split('\n')[0]) };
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
  return { built: true, ran: true, status: test.status, ...readReport(reportFile, app), output: test.output };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-faults-'));
const results = [];
let selfCheck = null;
try {
  const clone = path.join(tmp, 'repo');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  // A copy-on-write or hard-linked copy is quick; a plain copy is the fallback, as hard links
  // can't cross from one filesystem to another.
  const fast = process.platform === 'darwin' ? ['-cR'] : process.platform === 'linux' ? ['-al'] : null;
  const modules = [path.join(top, 'node_modules'), path.join(clone, 'node_modules')];
  if (!fast || spawnSync('cp', [...fast, ...modules]).status !== 0) {
    fs.rmSync(modules[1], { recursive: true, force: true });
    execFileSync('cp', ['-R', ...modules]);
  }
  // node_modules/niddy links to the clone's own packages/niddy, whose dist/ isn't in git.
  execFileSync(process.execPath, [path.join(clone, 'packages', 'niddy', 'scripts', 'build.mjs')], { cwd: clone, stdio: 'ignore' });
  const app = path.join(clone, project);

  // 1. The baseline.
  console.log(`Baseline: building the storefront at ${head.slice(0, 12)} and running its whole suite…`);
  const baseline = buildAndTest(app, 'baseline');
  if (!baseline.built || !baseline.ran || baseline.status !== 0 || baseline.failed.length || baseline.errors.length) {
    console.error(baseline.output.split('\n').slice(-40).join('\n'));
    throw new Error('The baseline must build and pass before any fault can prove anything. See the output above.');
  }
  execFileSync(process.execPath, [niddy, 'record', '--run', 'baseline', '--commit', head], { cwd: app, env });

  for (const fault of faults) {
    // 2. A clean HEAD, then the patch. Ignored files (.next, .niddy) stay: the map is in .niddy.
    execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
    execFileSync('git', ['-C', clone, 'clean', '-qfd', '--', project]);
    console.log(`\n${fault.name}: ${fault.what}`);
    const started = Date.now();
    const applied = spawnSync('git', ['-C', clone, 'apply', fault.file], { encoding: 'utf8' });
    if (applied.status !== 0) {
      results.push({ ...fault, result: "doesn't apply", caught: [], selected: null, missed: [], seconds: 0 });
      console.log(`  The patch no longer applies to the storefront; update it.\n  ${applied.stderr.trim()}`);
      continue;
    }

    // 3. The whole suite, on the faulty build.
    const full = buildAndTest(app, 'fault');
    if (!full.built) {
      results.push({ ...fault, result: 'caught by the build', caught: [], selected: null, missed: [], seconds: Math.round((Date.now() - started) / 1000) });
      console.log('  The build fails, so no test runs on it.');
      continue;
    }
    if (!full.ran) throw new Error(`${fault.name}: Playwright didn't write a report.\n${full.output.split('\n').slice(-40).join('\n')}`);
    // A server that never answers fails every run, so the fault is caught whatever is selected;
    // any other run that stopped short proves nothing, as no failed test reads as undetectable.
    const noServer = full.errors.some((e) => e.startsWith('Error: Timed out waiting') && e.includes('config.webServer'));
    if (!noServer && (full.errors.length || full.tests !== baseline.tests)) {
      throw new Error(`${fault.name}: the suite didn't run in full (${full.tests} of ${baseline.tests} tests): ${full.errors.join('; ') || 'no error given'}`);
    }

    // 4. Selection, for the patch.
    const answer = JSON.parse(execFileSync(process.execPath, [niddy, 'select', '--base', head, '--json'], { cwd: app, encoding: 'utf8', env }));
    let selected = 'all';
    if (!answer.runAll.length) {
      selected = new Set(answer.tests.map((t) => t.id));
      // A whole file runs every test in it: the ones that failed included.
      for (const f of answer.files) for (const id of baseline.byFile.get(f.file) ?? []) selected.add(id);
      for (const t of full.failed) if (answer.files.some((f) => f.file === t.file)) selected.add(t.id);
    }
    // How many tests niddy would have run, of the suite.
    const ran = selected === 'all' ? baseline.tests : selected.size;

    // 5. The verdict.
    const selectsNothing = selected !== 'all' && selected.size === 0 && answer.files.length === 0;
    const verdict = noServer
      ? { result: selectsNothing ? 'missed' : 'caught at server start', missed: [] }
      : judge(full.failed, selected);
    results.push({
      ...fault,
      ...verdict,
      caught: full.failed,
      selected: selected === 'all' ? 'all' : `${plural(answer.tests.length, 'test')}, ${plural(answer.files.length, 'whole file')}`,
      ran,
      of: baseline.tests,
      runAll: answer.runAll.map((r) => r.rule),
      seconds: Math.round((Date.now() - started) / 1000),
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
// Caught by a selection narrower than the suite: the faults that show selection skipping tests safely.
const narrowed = results.filter((r) => r.result === 'selected' && r.ran < r.of);
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : 0);
const missed = results.filter((r) => r.result === 'missed');
const stale = results.filter((r) => r.result === "doesn't apply");
const cell = (s) => String(s).replace(/\|/g, '\\|');
const table = [
  '| Fault | Area | What it breaks | Tests that caught it | niddy would run | Result |',
  '|---|---|---|---|---|---|',
  ...results.map(
    (r) =>
      `| ${r.name} | ${r.area} | ${cell(r.what)} | ${r.caught.length} | ${r.selected === null ? '–' : r.selected === 'all' ? `all ${r.of}: everything (${[...new Set(r.runAll)].join(', ')})` : `${r.ran} of ${r.of} (${r.selected})`} | ${r.result === 'undetectable' ? 'undetectable: no test fails' : r.result} |`,
  ),
].join('\n');
const summary = [
  `${counted.length - missed.length} of ${counted.length} counted faults had every test that caught them selected. ${narrowed.length} of them were caught by a selection narrower than the suite (a median of ${median(narrowed.map((r) => r.ran))} of ${results.find((r) => r.of)?.of ?? '?'} tests); the other ${counted.length - missed.length - narrowed.length} were caught because niddy ran every test. ${results.length - counted.length} weren't counted: ${results.filter((r) => r.result === 'undetectable').length} undetectable (no test fails: gaps in the storefront's suite), ${results.filter((r) => r.result === 'caught by the build').length} caught by the build, ${results.filter((r) => r.result === 'caught at server start').length} caught when the server wouldn't start${stale.length ? `, ${stale.length} whose patch no longer applies` : ''}.`,
  selfCheck === null
    ? 'The harness could not check itself: no fault was caught by a selection smaller than everything.'
    : selfCheck
      ? 'Self-check: with a catching test taken out of a selection, the harness reports a miss.'
      : 'Self-check FAILED: a doctored selection was not reported as a miss.',
].join('\n');
console.log(`\n${table}\n\n${summary}`);

fs.mkdirSync(path.join(root, '.niddy', 'faults'), { recursive: true });
fs.writeFileSync(path.join(root, '.niddy', 'faults', 'results.json'), JSON.stringify({ commit: head, results }, null, 2));
if (process.argv.includes('--write')) {
  const playwright = JSON.parse(fs.readFileSync(path.join(top, 'node_modules', '@playwright', 'test', 'package.json'), 'utf8')).version;
  // The storefront ran at HEAD, but the patches came from the working tree: say if they differ.
  const edited = execFileSync('git', ['status', '--porcelain', '--', faultsDir], { cwd: top, encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.trim() && !l.endsWith('RESULTS.md'));
  const at = `commit ${head.slice(0, 12)}${edited.length ? `, with uncommitted changes to ${edited.length} file(s) in faults/` : ''}`;
  fs.writeFileSync(
    path.join(faultsDir, 'RESULTS.md'),
    `# Fault injection results

Written by \`npm run faults -w apps/shop -- --write\`: each fault in this folder was applied to the
storefront at ${at}, the whole suite ran, and \`niddy select\` picked tests for
the patch. A fault is safe when every test that failed was selected. Node ${process.versions.node},
Playwright ${playwright}, ${new Date().toISOString().slice(0, 10)}.

${summary}

${table}
`,
  );
  console.log(`\nWrote ${path.relative(process.cwd(), path.join(faultsDir, 'RESULTS.md'))}.`);
}
if (missed.length || stale.length || selfCheck === false) process.exit(1);
