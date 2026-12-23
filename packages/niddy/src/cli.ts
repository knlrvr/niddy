// niddy CLI. bin/niddy.mjs, plain JavaScript, checks the Node version and imports this file, so
// an older Node gets a clear message rather than a syntax error from type stripping.
//
//   npx niddy map [--run <name> | --map <file>] [--dir <path>] [--json]
//     Reads <dir>/runs/<run>/*.json (defaults: .niddy, the newest run) and prints, for each test
//     attempt, the source files it touched. A retried test has one record per attempt.
//
//     With --map <file>, reads a map that `niddy record` wrote instead. --json prints the same
//     shape for both: each test with the files it touched, and each file with its tests.
//
//   npx niddy record [--run <name>] [--dir <path>] [--commit <sha>] [--repo <name>] [--out <file>]
//                    [--build-input <file>]... [--build-env <name>]...
//     Gathers a run into one map for the current commit, at <dir>/maps/<commit>.json.gz, with the
//     lockfile's hash and a fingerprint of the build's inputs (see src/fingerprint.ts). Run it from
//     the directory the tests ran in. --build-input and --build-env add files and environment
//     variables the build reads; environment values are hashed, never stored.
//
//   npx niddy select --base <branch> [--dir <path>] [--config <file>] [--playwright-config <file>] [--json]
//     Picks the tests a pull request can affect: finds the map at its merge base with <branch>
//     (or the newest one before it), lists the files changed since, and looks each one up. Every
//     selected test has its reasons. Settings come from niddy.config.ts here, if there is one
//     (see src/config.ts). The selection then grows by the suite's structure, from
//     `playwright test --list`: serial groups, files with hooks, and setup projects (src/expand.ts).
//     See src/select.ts.
//
//     With --run, runs it with Playwright. In shadow mode (the default, or --mode / the config's
//     mode) the whole suite runs instead; in selective mode the selection runs, except on a pull
//     request (--pr, NIDDY_PR_NUMBER or GitHub's event) sampled for audit. See src/sampling.ts.
//
//     With --report <file>, also writes the pull request report: the selected tests and why, the
//     skipped ones, time saved, the audit's result from the ledger, and known-flaky tests in the
//     selection. A file ending in .html gets one self-contained page; any other, Markdown. Give
//     --report more than once for both. See src/report.ts.
//
//   npx niddy audit --base <branch> [--run <name>] [--dir <path>] [--ledger <file>] [--classifications <file>]
//                   [--pr <number>] [--mode shadow|selective] [--json]
//     After a full-suite run: picks the selection niddy would have made against <branch>, as select
//     does, and appends one line to the audit ledger (default <dir>/audit/ledger.jsonl) with it,
//     the run's result and every raw miss, a failure in a test the selection would have skipped.
//     The ledger is never rewritten. Each miss is labelled likely flaky, likely regression or
//     unclear from the test's earlier main runs (audits with no pull request number), in a file
//     of its own (default classifications.jsonl beside the ledger). See src/audit.ts and
//     src/classify.ts. In selective mode, a pull request that isn't sampled for audit ran only its
//     selection, so it adds nothing.
//
//   npx niddy doctor [--config <file>] [--run <name>]
//     Checks the project's niddy setup and the last run's records. See src/doctor.ts.
//
//   npx niddy flake repro <test> [--project <name>] [--batch <n>] [--min <n>] [--max <n>]
//                         [--cpu <rate>] [--latency <ms>] [--workers <n>] [--playwright-config <file>] [--json]
//     Reruns one test (its ID, its title, or part of its title) in batches of --batch (default
//     10), each a Playwright run of its own with event recording on, until it has --min (default
//     10) passing and failing runs, or --max (default 100) attempts. --cpu, --latency and
//     --workers run it under stress. Every batch goes in the flake manifest,
//     <outDir>/flakes/<test id>.json, with its stress; batches under the same stress from earlier
//     invocations count. --whole-file runs the test's whole file, for a flake that depends on the
//     tests before it, and still counts only the test. See src/flake/repro.ts and src/stress.ts.
//
//   npx niddy flake explain <test> [--setting <key>] [--dir <path>] [--top <n>] [--html <file>] [--json]
//     Compares the passing and failing runs repro collected, under one setting (default: the one
//     with the most runs on its smaller side): environments first, then what tells them apart,
//     each labelled by how strong the evidence is. --html writes a failing run beside a passing one.
//     See src/flake/.
//
//   npx niddy flake verify <test> [--delay "<METHOD> <path>"] [--ms 500] [--runs 30] [--batch 5] [--whole-file] [--json]
//     Tests an explanation by intervening: a control batch runs the test as is, an intervention
//     batch with one response delayed (by default the one the most likely explanation names),
//     alternating in batches of --batch, the control with the same route and no delay, and
//     a one-sided Fisher's exact test says whether the delay made it fail more often: supported or
//     not supported, never proof. See src/flake/verify.ts and src/intervene.ts.
//
//   npx niddy flake clusters [--dir <path>] [--map <file>] [--json]
//     Explains every test with a flake manifest and groups those whose most likely explanation
//     reads the same, ranked by tests affected times their failure rate. With a coverage map
//     (--map, or the newest in <dir>/maps), names the files every test of a cluster touched and
//     no stable test did.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { CoverageMap, RunRecord } from './coverage-map.ts';
import type { ChangedFile } from './changed-files.ts';
import type { Mode, ResolvedConfig } from './config.ts';
import type { DoctorListing } from './doctor-reporter.ts';
import type { LedgerEntry } from './audit.ts';
import type { FoundMap, NoMap } from './find-map.ts';
import type { ClassificationEntry } from './classify.ts';
import type { FlakeManifest } from './flake/repro.ts';
import type { ImportGraph } from './imports.ts';
import type { RunPlan } from './sampling.ts';
import type { Selection } from './select.ts';

/** What `catch` caught, as a message: an Error's, or the thrown value itself. */
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const [command, ...args] = process.argv.slice(2);
// Everything after a bare -- goes to Playwright (select --run).
const passThrough = args.includes('--') ? args.slice(args.indexOf('--') + 1) : [];
const rest = args.includes('--') ? args.slice(0, args.indexOf('--')) : args;

function flag(name: string): string | undefined;
function flag<T>(name: string, fallback: T): string | T;
function flag(name: string, fallback?: unknown) {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
}

/** Every value of a flag that can be given more than once. */
function flags(name: string): string[] {
  return rest.flatMap((arg, i) => (arg === `--${name}` && rest[i + 1] !== undefined ? [rest[i + 1]] : []));
}

function usage(code = 0): never {
  console.log(`niddy: picks the Playwright tests a change can affect, audits the pick, and explains flaky tests

Usage:
  npx niddy map [--run <name>] [--dir <path>] [--json]   show each test and the files it touched
  npx niddy map --map <file> [--json]                    the same, from a map that niddy record wrote
  npx niddy record [--run <name>] [--commit <sha>]       save the run as a map for this commit
         [--build-input <file>] [--build-env <name>]     more files and env vars the build reads
  npx niddy select --base <branch> [--json]              list the tests this branch's changes can affect
         [--run [-- <playwright args>]]                  and run them with Playwright, exiting with its code
         [--mode shadow|selective] [--pr <number>]       shadow (the default) runs everything; selective runs
                                                         the selection, or everything on a sampled pull request
         [--report <file>]...                            write the pull request report: HTML for a .html file,
                                                         Markdown otherwise
         [--config <file>]                               settings (default: niddy.config.ts here)
         [--playwright-config <file>]                    the Playwright config to list and run the suite with
         [--timings]                                     print how long each step took, before any run
  npx niddy audit --base <branch> [--run <name>]         after a full run: log what selection would have
         [--ledger <file>] [--pr <number>] [--json]      skipped, and any failure in it, to the ledger
         [--mode shadow|selective]                       (a pull request selective mode didn't sample is skipped)
  npx niddy doctor [--config <file>] [--run <name>]      check the setup and the last run's records
  npx niddy flake repro <test> [--project <name>]        rerun one test until it has 10 passing and 10 failing
         [--min <n>] [--max <n>] [--batch <n>]           runs (or --max attempts, default 100), recording events
         [--cpu <rate>] [--latency <ms>] [--workers <n>] under CPU throttling, added latency or more workers
         [--whole-file]                                  with the tests before it in its file
  npx niddy flake explain <test> [--setting <key>]       what tells its failing runs from its passing ones
         [--html <file>]                                 with a failing run beside a passing one
  npx niddy flake clusters                               flaky tests grouped by their most likely explanation
  npx niddy flake verify <test> [--delay "GET /path"]    delay a response (default: the one the explanation names)
         [--ms <n>] [--runs <n>]                         and see if it fails more often than a control
  npx niddy help                                         show this message

Recording happens in your tests: import { test, expect } from 'niddy/playwright'.
select runs everything for [run-all] in a commit message or NIDDY_PR_TITLE, or the
"niddy: run-all" label in NIDDY_PR_LABELS. GitHub Actions passes both on its own.`);
  process.exit(code);
}

const cm = await import('./coverage-map.ts');
const fp = await import('./fingerprint.ts');

function loadRun() {
  const dir = path.resolve(flag('dir', '.niddy'));
  const runs = cm.listRuns(dir);
  if (runs.length === 0) {
    console.error(`No recordings in ${path.join(dir, 'runs')}. Run your Playwright tests with the niddy fixture first.`);
    process.exit(1);
  }
  const run = flag('run', runs[0]);
  if (!runs.includes(run)) {
    console.error(`Run "${run}" not found. Available runs: ${runs.join(', ')}`);
    process.exit(1);
  }
  return { dir, run, records: cm.readRun(dir, run) };
}

function readMapOrExit(file: string): CoverageMap {
  try {
    return cm.readMap(file);
  } catch (e) {
    console.error(`Can't read the map ${file}: ${message(e)}`);
    process.exit(1);
  }
}

function map() {
  const mapFile = flag('map');
  if (mapFile) return printMap(readMapOrExit(path.resolve(mapFile)), `map ${mapFile}`);
  const { run, records } = loadRun();
  // The same shape for a run and a map, so the two can be compared.
  if (rest.includes('--json')) return printMap(cm.buildMap(records, { ...unknownBuild, commit: null, dirty: null, repository: null, run, collectorVersion: cm.collectorVersion() }));

  const files = new Set(records.flatMap((r) => r.touched));
  const tests = new Set(records.map(cm.testKey));
  const attempts = records.length === tests.size ? '' : ` (${records.length} attempts)`;
  console.log(`\nniddy map: run "${run}", ${tests.size} tests${attempts}, ${files.size} source files\n`);
  for (const r of records) {
    const retried = r.attempt.retry > 0 || r.attempt.status !== 'passed';
    const attempt = retried ? `  (retry ${r.attempt.retry}: ${r.attempt.status})` : '';
    const status = r.incomplete ? '  (incomplete: a page closed before its coverage was read)' : '';
    console.log(`${r.test.file} › ${r.test.titlePath.join(' › ')}${attempt}${status}`);
    for (const f of r.touched) console.log(`    ${f}${!r.executed || r.executed.includes(f) ? '' : '  (loaded only)'}`);
    if (r.touched.length === 0) console.log('    (no source files recorded)');
    if (r.errors?.length) console.log(`    errors: ${r.errors.join(' | ')}`);
  }
  // The inverse view is the one selection will use: changed file -> tests to run. A test counts
  // once, whichever of its attempts touched the file.
  printFiles(cm.buildMap(records, { ...unknownBuild, commit: null, dirty: null, repository: null, run, collectorVersion: '' }));
}

// A run read on its own says nothing about the build it ran against.
const unknownBuild = { lockfile: null, build: null };

function printFiles(m: CoverageMap) {
  console.log('\nTests per source file:');
  for (const [f, ids] of Object.entries(m.files)) console.log(`    ${String(ids.length).padStart(3)}  ${f}`);
  const incomplete = Object.values(m.tests).filter((t) => t.incomplete).length;
  if (incomplete) console.log(`\n${incomplete} test(s) have incomplete coverage. Selection must always run them.`);
  console.log('');
}

/** Prints a map: as JSON with --json, otherwise each test and its files, then the file index. */
function printMap(m: CoverageMap, label?: string) {
  if (rest.includes('--json')) {
    console.log(JSON.stringify({ tests: m.tests, files: m.files }, null, 2));
    return;
  }
  const tests = Object.values(m.tests);
  const commit = m.meta.commit ? `, commit ${m.meta.commit.slice(0, 12)}${m.meta.dirty ? ' (uncommitted changes)' : ''}` : '';
  console.log(`\nniddy map: ${label}${commit}, ${tests.length} tests, ${Object.keys(m.files).length} source files\n`);
  for (const t of tests.sort((a, b) => `${a.file} ${a.titlePath.join(' ')}`.localeCompare(`${b.file} ${b.titlePath.join(' ')}`))) {
    const note = [t.attempts > 1 ? `${t.attempts} attempts, last ${t.status}` : t.status === 'passed' ? '' : t.status, t.incomplete ? 'incomplete' : '']
      .filter(Boolean)
      .join('; ');
    console.log(`${t.file} › ${t.titlePath.join(' › ')}${note ? `  (${note})` : ''}`);
    for (const f of t.touched) console.log(`    ${f}`);
    if (t.touched.length === 0) console.log('    (no source files recorded)');
  }
  printFiles(m);
}

/** A path relative to here if it's inside, else in full. */
const shown = (file: string) => (path.relative(process.cwd(), file).startsWith('..') ? file : path.relative(process.cwd(), file));

function record() {
  const { dir, run, records } = loadRun();
  const root = process.cwd();
  const state = cm.gitState(root);
  const commit = flag('commit', state.commit);
  if (!commit) {
    console.error('No git commit found here. Pass --commit <sha>.');
    process.exit(1);
  }
  const build = fp.fingerprintBuild(root, { files: flags('build-input'), env: flags('build-env') });
  const m = cm.buildMap(records, {
    commit,
    // A commit given by hand may not be the working tree's, so its state is unknown.
    dirty: flag('commit') ? null : state.dirty,
    repository: flag('repo', state.repository),
    run,
    collectorVersion: cm.collectorVersion(),
    lockfile: fp.hashLockfile(root, cm.gitRoot(root) ?? undefined),
    build,
  });
  const out = path.resolve(flag('out', path.join(dir, 'maps', `${commit}.json.gz`)));
  cm.writeMap(out, m);
  const tests = Object.values(m.tests);
  const incomplete = tests.filter((t) => t.incomplete).length;
  console.log(
    `niddy record: ${tests.length} tests and ${Object.keys(m.files).length} source files from run "${run}" -> ${shown(out)}` +
      (incomplete ? `\n${incomplete} test(s) have incomplete coverage. Selection will always run them.` : ''),
  );
  console.log(
    `Build fingerprint ${build.fingerprint.slice(0, 12)} from ${Object.keys(build.inputs).length} inputs; ` +
      (m.meta.lockfile ? `lockfile ${m.meta.lockfile.path}.` : 'no lockfile found.'),
  );
  if (m.meta.dirty) console.log('The working tree has uncommitted changes, so this map may not match the commit.');
}

/**
 * Grows a selection by the suite's structure (src/expand.ts), or turns it into a full run if
 * Playwright can't list the suite.
 */
function expand(selection: Selection, imports: ImportGraph, browserBranches: string[]) {
  const { listProject } = doctorModule;
  const { expandSelection, testFileTraits } = expandModule;
  let listing: DoctorListing;
  try {
    listing = listProject(process.cwd(), flag('playwright-config'));
    lastListing = listing;
  } catch (e) {
    // The first line that names the error, after the doctor's own header line.
    const lines = message(e).split('\n').map((l) => l.trim()).filter(Boolean);
    const detail = lines.find((l) => /error/i.test(l) && !l.startsWith("Playwright couldn't")) ?? lines.at(-1);
    const reason = `Playwright couldn't list the suite, so niddy can't tell how its tests depend on each other: ${detail}`;
    return { tests: [], files: [], runAll: [{ rule: 'no-listing', reason }] };
  }
  const traits = new Map<string, ReturnType<typeof testFileTraits>>();
  const traitsOf = (file: string) => {
    if (!traits.has(file)) {
      // The project files it imports, directly or not, where worker fixtures may be defined.
      const helpers = [];
      const seen = new Set([file]);
      const queue = [file];
      while (queue.length) {
        for (const next of imports.importsOf(queue.shift()!)) {
          if (seen.has(next)) continue;
          seen.add(next);
          queue.push(next);
          try {
            helpers.push({ file: next, text: fs.readFileSync(next, 'utf8') });
          } catch {}
        }
      }
      let text = '';
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {}
      traits.set(file, testFileTraits(text, helpers));
    }
    return traits.get(file)!;
  };
  return expandSelection(selection, listing, traitsOf, process.cwd(), browserBranches);
}

let doctorModule: typeof import('./doctor.ts');
let expandModule: typeof import('./expand.ts');
/** The suite as Playwright listed it for expansion, for its rootDir when running. */
let lastListing: DoctorListing;

/**
 * Stops with a message when the installed Playwright is older than niddy supports: a selection's
 * run and a flake's batches need --test-list, and a flake's batches need event recording and
 * stress that work (src/playwright-version.ts). A whole-suite run needs none of that, so shadow
 * mode and a run-everything fallback still work.
 */
async function refuseOldPlaywright(command: string) {
  const { playwrightProblem } = await import('./playwright-version.ts');
  const problem = playwrightProblem(process.cwd());
  if (!problem) return;
  console.error(`niddy ${command}: ${problem}`);
  process.exit(1);
}

/** Runs `playwright test` in this directory with the given arguments, showing its output, and gives its exit code. */
function playwright(extra: string[]): number {
  let cli: string;
  try {
    cli = createRequire(path.join(process.cwd(), 'noop.js')).resolve('@playwright/test/cli');
  } catch {
    console.error(`niddy select: @playwright/test isn't installed in ${process.cwd()}.`);
    return 1;
  }
  const config = flag('playwright-config');
  const result = spawnSync(process.execPath, [cli, 'test', ...(config ? ['--config', config] : []), ...extra, ...passThrough], { stdio: 'inherit' });
  return result.status ?? 1;
}

/**
 * Runs a selection, or the whole suite when it says to. After a selective run, the run's records
 * are compared with the map: if they ran on another browser or the build wrote its source maps
 * another way, the map didn't fit, and the whole suite runs after all.
 */
async function runSelection(selection: Selection, found: FoundMap | NoMap, plan: RunPlan): Promise<number> {
  // No map always runs everything (rule no-map), so a selection to run always has one.
  if (selection.runAll.length || !found.found) {
    console.log('niddy select: running the whole suite.\n');
    return playwright([]);
  }
  if (plan.runs === 'everything') {
    console.log(`niddy select: ${plan.reason}.\n`);
    return playwright([]);
  }
  if (!selection.tests.length && !selection.files.length) {
    console.log('niddy select: nothing to run.');
    return 0;
  }
  await refuseOldPlaywright('select --run');
  const { testList, afterRunMismatches } = await import('./run.ts');
  const { runNameFromEnv } = await import('./global-setup.ts');
  const dir = path.resolve(flag('dir', '.niddy'));
  const listFile = path.join(dir, 'test-list.txt');
  fs.mkdirSync(dir, { recursive: true });
  const lines = testList(selection, lastListing.rootDir, process.cwd());
  fs.writeFileSync(listFile, `# Written by niddy select --run.\n${lines.join('\n')}\n`);
  console.log(`niddy select: running ${selection.tests.length} test(s) and ${selection.files.length} whole file(s), listed in ${shown(listFile)}.\n`);
  const started = Date.now();
  const code = playwright(['--test-list', listFile]);

  // This run's records only: a config without niddyGlobalSetup leaves older ones behind.
  const runDir = path.join(dir, 'runs', runNameFromEnv());
  const records = fs.existsSync(runDir)
    ? fs
        .readdirSync(runDir)
        .filter((f) => f.endsWith('.json') && fs.statSync(path.join(runDir, f)).mtimeMs >= started)
        .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')))
    : [];
  const mismatches = afterRunMismatches(found.map.meta, records);
  if (!mismatches.length) return code;
  console.log(`\nniddy select: the map doesn't fit this pull request, so the selection can't be trusted. Running the whole suite:`);
  for (const m of mismatches) console.log(`  - ${m.reason} [${m.rule}]`);
  console.log('');
  return playwright([]);
}

/** The audit ledger: --ledger, or <dir>/audit/ledger.jsonl. */
const ledgerPath = () => path.resolve(flag('ledger', path.join(flag('dir', '.niddy'), 'audit', 'ledger.jsonl')));
/** The labels of its misses: --classifications, or classifications.jsonl beside the ledger. */
const classificationsPath = () => path.resolve(flag('classifications', path.join(path.dirname(ledgerPath()), 'classifications.jsonl')));

/**
 * The run plan (src/sampling.ts): the mode from --mode or the config, and the pull request from
 * --pr, NIDDY_PR_NUMBER or GitHub's event.
 */
async function planFor(command: string, config: ResolvedConfig) {
  const { MODES } = await import('./config.ts');
  const { pullRequestFromEnv } = await import('./overrides.ts');
  const { runPlan } = await import('./sampling.ts');
  const mode = flag('mode', config.mode) as Mode;
  if (!MODES.includes(mode)) {
    console.error(`niddy ${command}: --mode takes ${MODES.join(' or ')}, not "${mode}".`);
    process.exit(1);
  }
  const pr = flag('pr');
  const pullRequest = pr !== undefined ? Number(pr) : pullRequestFromEnv().number;
  if (pr !== undefined && !(Number.isInteger(pullRequest) && pullRequest! > 0)) {
    console.error(`niddy ${command}: --pr takes a pull request number, not "${pr}".`);
    process.exit(1);
  }
  return { mode, pullRequest, share: config.auditShare, ...runPlan(mode, pullRequest, config.auditShare) };
}

/**
 * The selection for this branch against --base, as `niddy select` makes it: the map, the changed
 * files, the safety rules, overrides and compatibility checks, then the suite's structure. The
 * command name is for messages.
 */
/** How long each step of a selection took, in order, for --timings. */
const timings: [step: string, ms: number][] = [];
/** Runs `fn`, counting its time as `step`: once per step, or added to an earlier one. */
function timed<T>(step: string, fn: () => T): T {
  const start = performance.now();
  const done = () => {
    const ms = performance.now() - start;
    const known = timings.find((s) => s[0] === step);
    if (known) known[1] += ms;
    else timings.push([step, ms]);
  };
  const result = fn();
  if (result instanceof Promise) return result.finally(done) as T;
  done();
  return result;
}

async function makeSelection(command: string) {
  doctorModule = await import('./doctor.ts');
  expandModule = await import('./expand.ts');
  const base = flag('base');
  if (!base) {
    console.error(`niddy ${command}: pass --base <branch>: the branch the pull request merges into, such as main or origin/main.`);
    process.exit(1);
  }
  const { FindMapError, findMapForBase } = await import('./find-map.ts');
  const { changedFiles } = await import('./changed-files.ts');
  const { selectTests } = await import('./select.ts');
  const { loadConfig } = await import('./config.ts');

  let config: ResolvedConfig;
  try {
    config = await timed('config', () => loadConfig(process.cwd(), flag('config')));
  } catch (e) {
    console.error(`niddy ${command}: ${message(e)}`);
    process.exit(1);
  }

  let found: FoundMap | NoMap;
  try {
    found = timed('map lookup', () => findMapForBase(base, { dir: flag('dir', '.niddy') }));
  } catch (e) {
    if (!(e instanceof FindMapError)) throw e;
    console.error(`niddy ${command}: ${e.message}`);
    process.exit(1);
  }
  // Files the map doesn't know are linked through their importers, from a scan of the project.
  const { scanImports } = await import('./imports.ts');
  const imports = timed('import scan', () => scanImports(process.cwd()));
  // The rules that look inside a changed file read it from the working tree.
  const readChanged = (file: string) => {
    try {
      return fs.readFileSync(path.resolve(file), 'utf8');
    } catch {
      return null;
    }
  };
  // Files changed between an older map and the merge base count as changed, then the branch's own.
  const changes = [...(found.found ? found.changedSinceMap : []), ...timed('changed files', () => changedFiles(found.mergeBase))];
  const selection = found.found
    ? await (async () => {
        // In a monorepo, which package a changed file outside the project is in, and whether the project reaches it.
        const { scanWorkspace } = await import('./workspace.ts');
        const workspace = timed('workspace', () =>
          scanWorkspace(process.cwd(), { mapFiles: Object.keys(found.map.files), importTargets: [...imports.outside], mentions: (n: string) => imports.mentions(n) }),
        );
        const options = { read: readChanged, importersOf: (file: string) => imports.importersOf(file), scopeOf: (file: string) => workspace.scope(file) };
        return timed('rules', () => selectTests(found.map, changes, config, options));
      })()
    : ({ runAll: [{ rule: 'no-map', reason: `${found.reason} Record one on ${base} with niddy record.` }], tests: [], files: [], ignored: [], total: 0 } satisfies Selection);
  // A person asking for everything: [run-all] in a commit or the title, or the run-all label.
  const { overrides, pullRequestFromEnv } = await import('./overrides.ts');
  const log = timed('overrides', () => execFileSync('git', ['log', '--format=%H%x00%B%x1e', `${found.mergeBase}..HEAD`], { encoding: 'utf8' }));
  const commits = log
    .split('\x1e')
    .map((entry: string) => entry.trim())
    .filter(Boolean)
    .map((entry: string) => ({ sha: entry.slice(0, entry.indexOf('\0')), message: entry.slice(entry.indexOf('\0') + 1) }));
  const asked = overrides(commits, pullRequestFromEnv());
  // A map recorded against another build, lockfile, collector or Playwright can't answer for this one.
  if (found.found) {
    const { mapMismatches, stateBeforeRun } = await import('./compatibility.ts');
    selection.runAll.unshift(...timed('compatibility', () => mapMismatches(found.map.meta, stateBeforeRun(process.cwd(), found.map.meta))));
  }
  selection.runAll.unshift(...asked);
  if (found.found && !selection.runAll.length) {
    // Changed files that branch on the browser, which Chromium's coverage can't vouch for: as
    // they are now, or as they were at the map's commit, so removing a branch counts too.
    const { engineSpecific } = await import('./browsers.ts');
    const { describeChange } = await import('./select.ts');
    const atMap = (file: string) => {
      try {
        return execFileSync('git', ['show', `${found.mapCommit}:./${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        return null;
      }
    };
    const ignored = new Set(selection.ignored.map((i) => i.file));
    const browserBranches: string[] = [];
    const browserStart = performance.now();
    for (const change of changes) {
      if (ignored.has(change.path)) continue;
      const now = change.status === 'deleted' ? null : readChanged(change.path);
      const before = change.status === 'added' ? null : atMap(change.oldPath ?? change.path);
      const whyNow = now === null ? null : engineSpecific(now);
      const whyBefore = before === null ? null : engineSpecific(before);
      if (whyNow) browserBranches.push(`${describeChange(change)} branches on the browser: ${whyNow}`);
      else if (whyBefore) browserBranches.push(`${describeChange(change)} branched on the browser before this change: ${whyBefore}`);
    }
    timings.push(['browser checks', performance.now() - browserStart]);
    const expanded = timed('suite structure', () => expand(selection, imports, browserBranches));
    if (expanded) Object.assign(selection, expanded);
  }
  for (const note of found.skipped) console.error(`niddy ${command}: skipped a map it couldn't read: ${note}`);
  return { base, found, changes, selection, config };
}

async function select() {
  if (rest.includes('--run') && rest.includes('--json')) {
    console.error('niddy select: --run prints Playwright\'s output, so it can\'t be combined with --json.');
    process.exit(1);
  }
  const { base, found, changes, selection, config } = await makeSelection('select');
  const plan = await planFor('select', config);
  const { formatSelection } = await import('./select.ts');
  const { timeAvoidedFromMap, timeSavedLines, wallClockRatio } = await import('./time-saved.ts');
  const { LedgerError, readLedger } = await import('./audit.ts');
  // Test time from the map's durations; wall-clock from the ledger's timed full runs, if it's sound.
  let wall: { runs: number; ratio: number | null } = { runs: 0, ratio: null };
  let ledgerNote = null;
  let audited: { lines: string[]; entries: LedgerEntry[] } = { lines: [], entries: [] };
  let labels: ClassificationEntry[] = [];
  try {
    timed('ledger', () => {
      audited = readLedger(ledgerPath());
      wall = wallClockRatio(audited.entries);
      if (flags('report').length) labels = readLedger<ClassificationEntry>(classificationsPath()).entries;
    });
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    ledgerNote = `niddy select: can't use the audit ledger for a wall-clock estimate: ${e.message}`;
  }
  const time = found.found ? timeAvoidedFromMap(found.map, selection) : null;
  const shadow = plan.runs === 'everything' && !selection.runAll.length;

  const where = found.found
    ? `map of ${found.mapCommit.slice(0, 12)}${found.commitsBack ? `, ${found.commitsBack} commit(s) before the merge base ${found.mergeBase.slice(0, 12)}` : ' (the merge base)'}`
    : `merge base ${found.mergeBase.slice(0, 12)}, no map`;
  if (rest.includes('--json')) {
    const map = found.found ? { commit: found.mapCommit, commitsBack: found.commitsBack, file: shown(found.file) } : null;
    const configFile = config.file ? shown(config.file) : null;
    const timeJson = time && { ...time, wallClock: { ...wall, savedMs: wall.ratio === null ? null : time.avoidedMs * wall.ratio } };
    console.log(JSON.stringify({ base, mergeBase: found.mergeBase, map, config: configFile, plan, time: timeJson, changes, ...selection }, null, 2));
  } else {
    console.log(formatSelection(selection, changes, `against ${base}, ${where}`));
    console.log(`${plan.reason}.`);
    if (time) for (const line of timeSavedLines(shadow ? 'Selective mode would avoid' : 'Test time avoided:', time.avoidedMs, time.totalMs, wall)) console.log(line);
  }
  if (ledgerNote) console.error(ledgerNote);
  if (flags('report').length) {
    const { htmlReport, pullRequestReport } = await import('./report.ts');
    const { knownFlaky, missCounts } = await import('./classify.ts');
    const { explanationFor, reproHistory } = await import('./flake/history.ts');
    const { readManifests } = await import('./flake/repro.ts');
    const { auditStats } = await import('./confidence.ts');
    const outDir = path.resolve(flag('dir', '.niddy'));
    const manifests = readManifests(outDir);
    const repro = reproHistory(outDir, manifests);
    const { lineHash } = await import('./audit.ts');
    const input = timed('report', () => ({
      selection,
      map: found.found ? found.map : null,
      plan,
      time,
      wall,
      counts: missCounts(audited.lines, audited.entries, labels, lineHash),
      stats: auditStats(audited.entries),
      flaky: selection.runAll.length
        ? []
        : selection.tests.flatMap((t) => {
            const f = knownFlaky(audited.entries, t.id, repro.get(t.id));
            return f ? [{ ...t, ...f, ...(f.repro ? { explanation: explanationFor(outDir, t.id, manifests) } : {}) }] : [];
          }),
    }));
    // One file per --report: HTML for a name ending in .html, Markdown otherwise.
    for (const file of flags('report')) {
      const out = path.resolve(file);
      const asHtml = /\.html?$/i.test(out);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const report = timed('report', () => (asHtml ? htmlReport(input) : pullRequestReport(input)));
      fs.writeFileSync(out, report);
      if (!rest.includes('--json')) console.log(`Wrote the pull request report to ${shown(out)}${asHtml ? ', as one HTML page' : ''}.`);
    }
  }
  // From the process's start, so loading Node and niddy's modules counts too; before any run.
  if (rest.includes('--timings')) {
    const steps = timings.map(([step, ms]) => `${step} ${Math.round(ms)} ms`).join(', ');
    console.error(`niddy select: took ${Math.round(performance.now())} ms: ${steps}.`);
  }
  if (rest.includes('--run')) process.exitCode = await runSelection(selection, found, plan);
}

/**
 * Audits a full-suite run: the selection niddy would have made against --base, the run's result,
 * and every failure in a test the selection would have skipped, appended to the ledger.
 */
async function audit() {
  const { appendToLedger, auditedTests, LEDGER_SCHEMA, LedgerError, lineHash, rawMisses, readLedger, results, runTime, suiteResult } = await import('./audit.ts');
  const { timeSavedLines, wallClockRatio } = await import('./time-saved.ts');
  const { CLASSIFICATION_SCHEMA, classifyMiss, missCounts } = await import('./classify.ts');
  const { reproHistory } = await import('./flake/history.ts');
  const { auditStats, percent } = await import('./confidence.ts');
  const { run, records } = loadRun();
  const { base, found, selection, config } = await makeSelection('audit');
  const plan = await planFor('audit', config);
  if (!plan.audited) {
    console.log(`niddy audit: ${plan.reason}, which isn't a full run to audit. Nothing added to the ledger.`);
    return;
  }
  const { pullRequest } = plan;
  const commit = cm.gitState(process.cwd()).commit;
  if (!commit) {
    console.error('niddy audit: no git commit found here.');
    process.exit(1);
  }
  const tests = auditedTests(records);
  const misses = rawMisses(selection, tests);
  const time = runTime(records, selection);
  const entry: Omit<LedgerEntry, 'prev'> = {
    schema: LEDGER_SCHEMA,
    recordedAt: new Date().toISOString(),
    commit,
    base,
    mergeBase: found.mergeBase,
    mapCommit: found.found ? found.mapCommit : null,
    pullRequest,
    run,
    selection: {
      runAll: selection.runAll.map(({ rule, reason }) => ({ rule, reason })),
      tests: selection.tests.map((t) => t.id),
      files: selection.files.map((f) => f.file),
      total: selection.total,
    },
    suite: suiteResult(tests),
    time,
    results: results(tests),
    misses,
  };
  const ledger = ledgerPath();
  const classificationsFile = classificationsPath();
  // Both files are checked before either is written, so a refusal writes nothing.
  let before: { lines: string[]; entries: LedgerEntry[] };
  let classified: (ReturnType<typeof classifyMiss> & { miss: (typeof misses)[number] })[];
  let line: string;
  try {
    before = readLedger(ledger);
    readLedger(classificationsFile);
    line = appendToLedger(ledger, entry);
    // Each miss's label, from the main runs before this one, beside the ledger, never in it.
    // A test flake repro has seen pass and fail is likely flaky, whatever main's history says.
    const repro = reproHistory(path.resolve(flag('dir', '.niddy')));
    classified = misses.map((m) => ({ miss: m, ...classifyMiss(m, before.entries, repro.get(m.id)) }));
    for (const { miss, label, reason, evidence } of classified) {
      appendToLedger<ClassificationEntry>(classificationsFile, {
        schema: CLASSIFICATION_SCHEMA,
        classifiedAt: entry.recordedAt,
        ledgerLine: lineHash(line),
        test: miss.id,
        label,
        reason,
        evidence,
      });
    }
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    console.error(`niddy audit: won't add to a ledger that was changed. ${e.message}\nLedger lines are never rewritten; restore the file from where it's kept.`);
    process.exit(1);
  }
  // The entry as the ledger holds it now, with the hash of the line before.
  const written = JSON.parse(line) as LedgerEntry;
  const counts = missCounts([...before.lines, line], [...before.entries, written], readLedger<ClassificationEntry>(classificationsFile).entries, lineHash);
  const stats = auditStats([...before.entries, written]);
  if (rest.includes('--json')) {
    console.log(JSON.stringify({ ...entry, classifications: classified.map(({ miss, ...c }) => ({ test: miss.id, ...c })), ledger: { ...counts, ...stats } }, null, 2));
    return;
  }
  const { suite } = entry;
  const would = selection.runAll.length
    ? `would have run the whole suite (${[...new Set(selection.runAll.map((r) => r.rule))].join(', ')})`
    : `would have run ${selection.tests.length} test(s) and ${selection.files.length} whole file(s)`;
  console.log(
    `niddy audit: run "${run}" at ${commit.slice(0, 12)}${pullRequest ? ` (pull request #${pullRequest})` : ''}: ${suite.tests} tests, ${suite.failed} failed, ${suite.flaky} flaky. ` +
      `Against ${base}, niddy ${would}.`,
  );
  console.log(misses.length ? `${misses.length} raw miss(es), failures in tests niddy would have skipped:` : '0 raw misses.');
  for (const { miss: t, label, reason } of classified) {
    console.log(`  ${t.file} › ${t.titlePath.join(' › ')}${t.project ? ` [${t.project}]` : ''}: ${t.attempts.join(', ')}. ${label[0].toUpperCase()}${label.slice(1)}: ${reason}.`);
  }
  // The raw count first, always, with the labels beside it.
  console.log(
    `Ledger: ${counts.raw} raw miss${counts.raw === 1 ? '' : 'es'} across ${counts.audits} audit${counts.audits === 1 ? '' : 's'}` +
      (counts.raw ? ` (${counts['likely flaky']} likely flaky, ${counts['likely regression']} likely regression, ${counts.unclear} unclear).` : '.'),
  );
  console.log(
    stats.selective
      ? `Miss rate: ${stats.withMisses} of ${stats.selective} audit${stats.selective === 1 ? '' : 's'} where niddy would have skipped tests had a raw miss; 95% upper bound ${percent(stats.upperBound)}.`
      : 'Miss rate: no audit yet where niddy would have skipped tests, so nothing is known.',
  );
  for (const l of timeSavedLines('The tests niddy would have skipped took', time.avoidedMs, time.testMs, wallClockRatio([...before.entries, written]))) console.log(l);
  const rules = Object.entries(stats.fallbackRules).map(([rule, n]) => `${rule} ${n}`).join(', ');
  console.log(`Fallback: the whole suite in ${stats.fallback} of ${stats.audits} audit${stats.audits === 1 ? '' : 's'} (${percent(stats.fallback / stats.audits)})${rules ? `: ${rules}` : ''}.`);
  console.log(`Added to ${shown(ledger)}${classified.length ? ` and ${shown(classificationsFile)}` : ''}.`);
}

/**
 * The test `niddy flake <command>` names, found with Playwright's --list: its manifest (read, or
 * new), a test-list file for it (its whole file with --whole-file), and Playwright's CLI.
 */
async function flakeTest(command: string, query: string) {
  await refuseOldPlaywright(`flake ${command}`);
  const repro = await import('./flake/repro.ts');
  const { listProject } = await import('./doctor.ts');
  const config = flag('playwright-config');
  let listing: DoctorListing;
  try {
    listing = listProject(process.cwd(), config);
  } catch (e) {
    console.error(`niddy flake ${command}: ${message(e)}`);
    process.exit(1);
  }
  const found = repro.findTests(listing.tests, query, flag('project'));
  if (found.length !== 1) {
    console.error(
      found.length
        ? `niddy flake ${command}: "${query}" names ${found.length} tests. Give its ID or full title, or --project:\n${found.map((t) => `  ${t.id}  [${t.project}] ${t.title}`).join('\n')}`
        : `niddy flake ${command}: no test matches "${query}".`,
    );
    process.exit(1);
  }
  const test = found[0];
  const project = listing.projects.find((p) => p.name === test.project);
  const outDir = path.resolve(process.cwd(), project?.outDir ?? '.niddy');
  const manifestFile = repro.manifestPath(outDir, test.id);
  const file = path.relative(process.cwd(), test.file).split(path.sep).join('/');
  const manifest: FlakeManifest = repro.readManifest(manifestFile) ?? {
    schema: repro.MANIFEST_SCHEMA,
    test: { id: test.id, file, titlePath: test.titlePath, project: test.project },
    executions: [],
  };
  const { testList } = await import('./run.ts');
  const listFile = path.join(outDir, 'flakes', `${test.id}.test-list.txt`);
  fs.mkdirSync(path.dirname(listFile), { recursive: true });
  // --whole-file runs the test's whole file, for a flake that depends on the tests before it.
  const lines = rest.includes('--whole-file')
    ? [`${test.project ? `[${test.project}] › ` : ''}${path.relative(listing.rootDir, test.file).split(path.sep).join('/')}`]
    : testList({ tests: [{ file, titlePath: test.titlePath, project: test.project }], files: [] }, listing.rootDir, process.cwd());
  fs.writeFileSync(listFile, `# Written by niddy flake ${command}.\n${lines.join('\n')}\n`);

  let cli: string;
  try {
    cli = createRequire(path.join(process.cwd(), 'noop.js')).resolve('@playwright/test/cli');
  } catch {
    console.error(`niddy flake ${command}: @playwright/test isn't installed in ${process.cwd()}.`);
    process.exit(1);
  }
  return { test, outDir, manifestFile, manifest, listFile, cli, config };
}

/** Runs the test list `n` times in one Playwright run named `run`, and counts the test's outcomes in its records. */
type FlakeTarget = Awaited<ReturnType<typeof flakeTest>>;

async function flakeBatch(
  command: string,
  { cli, config, listFile, manifest, outDir }: Pick<FlakeTarget, 'cli' | 'config' | 'listFile' | 'manifest' | 'outDir'>,
  run: string,
  n: number,
  env: Record<string, string>,
  workers?: number,
) {
  const repro = await import('./flake/repro.ts');
  const result = spawnSync(
    process.execPath,
    [cli, 'test', ...(config ? ['--config', config] : []), '--test-list', listFile, '--repeat-each', String(n), '--retries', '0', ...(workers ? ['--workers', String(workers)] : []), '--reporter', 'dot', ...passThrough],
    { encoding: 'utf8', env: { ...process.env, NIDDY_RUN: run, ...env }, maxBuffer: 64 * 1024 * 1024 },
  );
  const runDir = path.join(outDir, 'runs', run);
  const records = fs.existsSync(runDir) ? fs.readdirSync(runDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8'))) : [];
  const counts = repro.countOutcomes(records, manifest.test);
  if (counts.passed + counts.failed === 0) {
    console.error(`niddy flake ${command}: the batch left no records of the test in ${shown(runDir)}. Does it use niddy's fixture, and does the config's globalSetup include niddyGlobalSetup?\n${`${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-20).join('\n')}`);
    process.exit(1);
  }
  return counts;
}

/** `niddy flake repro <test>`. */
async function flakeRepro() {
  const repro = await import('./flake/repro.ts');
  const { checkStress } = await import('./stress.ts');
  const query = rest[1];
  if (!query || query.startsWith('--')) {
    console.error('niddy flake repro: name the test to rerun: its ID, its title, or part of its title.');
    process.exit(1);
  }
  function number(name: string): number | undefined;
  function number(name: string, fallback: number): number;
  function number(name: string, fallback?: number) {
    const value = flag(name);
    if (value === undefined) return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) {
      console.error(`niddy flake repro: --${name} must be a number, not "${value}".`);
      process.exit(1);
    }
    return n;
  }
  let checked: ReturnType<typeof checkStress>;
  try {
    checked = checkStress({ cpu: number('cpu'), latency: number('latency'), workers: number('workers') });
  } catch (e) {
    console.error(`niddy flake repro: ${message(e)}`);
    process.exit(1);
  }
  const stress = Object.keys(checked).length ? checked : null;
  const min = number('min', repro.MIN_RUNS);
  const max = number('max', 100);
  const batch = number('batch', 10);

  const { test, outDir, manifestFile, manifest, listFile, cli, config } = await flakeTest('repro', query);
  const scope = rest.includes('--whole-file') ? 'file' : undefined;
  const key = repro.settingKey(stress, scope);
  const json = rest.includes('--json');
  const say = (line: string) => !json && console.log(line);
  say(`niddy flake repro: [${test.project}] ${test.title}, under ${key === 'none' ? 'no stress' : key}.`);
  let sofar = repro.totals(manifest.executions, stress, scope);
  if (sofar.attempts) say(`Earlier batches under the same stress: ${sofar.passed} passed, ${sofar.failed} failed.`);
  for (let n = repro.nextBatch(sofar, { min, max, batch }); n > 0; n = repro.nextBatch(sofar, { min, max, batch })) {
    const run = repro.batchRunName(test.id, stress, Date.now(), scope);
    const startedAt = Date.now();
    const counts = await flakeBatch('repro', { cli, config, listFile, manifest, outDir }, run, n, { NIDDY_EVENTS: '1', NIDDY_STRESS: JSON.stringify(stress ?? {}) }, stress?.workers);
    manifest.executions.push({ run, stress, ...(scope ? { scope } : {}), startedAt, ...counts });
    repro.writeManifest(manifestFile, manifest);
    sofar = repro.totals(manifest.executions, stress, scope);
    say(`  batch of ${n}: ${counts.passed} passed, ${counts.failed} failed (so far ${sofar.passed} passed, ${sofar.failed} failed)`);
  }
  const enough = sofar.passed >= min && sofar.failed >= min;
  if (json) {
    console.log(JSON.stringify({ test: manifest.test, stress, ...(scope ? { scope } : {}), ...sofar, enough, manifest: manifestFile }, null, 2));
  } else if (enough) {
    console.log(`Under ${key === 'none' ? 'no stress' : key}: ${sofar.passed} passed and ${sofar.failed} failed in ${sofar.executions} batches, enough to compare. Batches are listed in ${shown(manifestFile)}.`);
  } else if (sofar.failed === 0) {
    console.log(`It passed all ${sofar.passed} times under ${key === 'none' ? 'no stress' : key}. Try stress (--cpu 4, --latency 200, --workers 4), --whole-file if it may depend on the tests before it, or a higher --max.`);
  } else {
    console.log(`Under ${key === 'none' ? 'no stress' : key}: ${sofar.passed} passed and ${sofar.failed} failed in ${sofar.attempts} attempts, short of ${min} on each side. Run it again to add batches, or raise --max.`);
  }
}

/** `niddy flake verify <test>`: an intervention batch against a control batch. */
async function flakeVerify() {
  const repro = await import('./flake/repro.ts');
  const v = await import('./flake/verify.ts');
  const { checkIntervention } = await import('./intervene.ts');
  const query = rest[1];
  if (!query || query.startsWith('--')) {
    console.error('niddy flake verify: name the test: its ID, its title, or part of its title.');
    process.exit(1);
  }
  const runs = Number(flag('runs', v.DEFAULT_RUNS));
  const ms = Number(flag('ms', v.DEFAULT_DELAY_MS));
  if (!(runs >= 2) || !(ms > 0)) {
    console.error('niddy flake verify: --runs must be at least 2 and --ms above 0.');
    process.exit(1);
  }
  const target = await flakeTest('verify', query);
  // The intervention: --delay, or the one the test's most likely explanation suggests.
  let intervention;
  let because;
  const delay = flag('delay');
  try {
    if (delay) {
      const parsed = v.parseTarget(delay);
      intervention = { ...checkIntervention({ delay: { ...parsed, ms } }), target: delay };
      because = 'as asked';
    } else {
      const { explain } = await import('./flake/explain.ts');
      const manifest = repro.readManifest(target.manifestFile);
      if (!manifest?.executions.length) throw new Error(`no repro runs to explain. Collect them (npx niddy flake repro "${query}"), or name what to delay with --delay "GET /api/session".`);
      const top = explain(target.outDir, manifest).hypotheses[0];
      if (!top) throw new Error('Explain has no hypothesis to verify. Name what to delay with --delay "GET /api/session".');
      intervention = v.suggestIntervention(top.lead, ms);
      if (!intervention) throw new Error(`niddy can't intervene on "${top.lead.text}" by itself. Name what to delay with --delay "GET /api/session".`);
      because = `to test the most likely explanation: ${top.lead.text}`;
    }
  } catch (e) {
    console.error(`niddy flake verify: ${message(e)}`);
    process.exit(1);
  }
  const json = rest.includes('--json');
  const say = (line: string) => !json && console.log(line);
  const t = target.test;
  say(`niddy flake verify: [${t.project}] ${t.title}`);
  say(`Intervention: delay ${intervention.target} by ${intervention.delay.ms} ms, ${because}.`);
  const id = t.id.replace(/[^a-z0-9]/gi, '').slice(0, 12);
  const name = (kind: string) => `verify-${id}-${kind}-${Date.now().toString(36)}`;
  const { target: _shown, ...applied } = intervention;
  // Control and intervention alternate in small batches, so drift over time (a warming server, a
  // busy machine) falls on both. The control is a sham: the same route, with no delay.
  const batch = Math.max(1, Number(flag('batch', 5)));
  const sham = { delay: { ...applied.delay, ms: 0 } };
  type Counts = { passed: number; failed: number };
  const control = { passed: 0, failed: 0 };
  const intervened = { passed: 0, failed: 0 };
  const add = (to: Counts, counts: Counts) => ((to.passed += counts.passed), (to.failed += counts.failed));
  for (let done = 0; done < runs; done += batch) {
    const n = Math.min(batch, runs - done);
    add(control, await flakeBatch('verify', target, name('control'), n, { NIDDY_INTERVENE: JSON.stringify(sham) }));
    add(intervened, await flakeBatch('verify', target, name('delay'), n, { NIDDY_INTERVENE: JSON.stringify(applied) }));
    say(`  ${done + n} of ${runs} each: ${intervened.failed} failed with the delay, ${control.failed} without`);
  }
  const result = v.verdict(control, intervened);
  if (json) {
    console.log(JSON.stringify({ test: target.manifest.test, intervention: applied, target: intervention.target, ...result }, null, 2));
    return;
  }
  const share = (b: Counts) => `${b.failed} of ${b.failed + b.passed}`;
  console.log(`\nFailed in ${share(intervened)} runs with the delay, ${share(control)} without (p = ${result.p.toPrecision(2)}).`);
  console.log(
    result.supported
      ? 'Supported: delaying it made the test fail more often. That fits the explanation; it doesn\'t prove it, as the delay could break the test another way.'
      : `Not supported: the delay didn't make it fail clearly more often (it needs p under ${v.VERIFY_ALPHA} and at least ${Math.round(v.MIN_INCREASE * 100)} points more). The explanation may still hold through something the delay doesn't reach.`,
  );
  if (!result.supported && result.nearCeiling) console.log(`The control already failed in ${share(control)} runs, which leaves little room to fail more. More --runs may tell.`);
}

/** `niddy flake explain <test>`. */
async function flakeExplain() {
  const repro = await import('./flake/repro.ts');
  const { explain } = await import('./flake/explain.ts');
  const query = rest[1];
  if (!query || query.startsWith('--')) {
    console.error('niddy flake explain: name the test: its ID, its title, or part of its title.');
    process.exit(1);
  }
  const outDir = path.resolve(flag('dir', '.niddy'));
  const found = repro.findManifests(repro.readManifests(outDir), query);
  if (found.length !== 1) {
    console.error(
      found.length
        ? `niddy flake explain: "${query}" names ${found.length} tests:\n${found.map((m) => `  ${m.test.id}  [${m.test.project}] ${m.test.titlePath.join(' › ')}`).join('\n')}`
        : `niddy flake explain: no runs of "${query}" in ${shown(path.join(outDir, 'flakes'))}. Collect them first: npx niddy flake repro "${query}".`,
    );
    process.exit(1);
  }
  let result;
  try {
    result = explain(outDir, found[0], flag('setting'));
  } catch (e) {
    console.error(`niddy flake explain: ${message(e)}`);
    process.exit(1);
  }
  const top = Number(flag('top', 5));
  if (rest.includes('--json')) {
    const { alignment, ...rest } = result;
    console.log(JSON.stringify({ ...rest, reference: alignment.reference, hypotheses: result.hypotheses.slice(0, top).map((h) => ({ ...h, lead: { ...h.lead, runs: undefined }, facts: h.facts.map((f) => f.text) })) }, null, 2));
    return;
  }
  const t = result.test;
  const report = await import('./flake/report.ts');
  const htmlFile = flag('html');
  if (htmlFile) {
    fs.mkdirSync(path.dirname(path.resolve(htmlFile)), { recursive: true });
    fs.writeFileSync(htmlFile, report.explanationHtml(result, { top }));
  }
  console.log(`niddy flake explain: ${t.project ? `[${t.project}] ` : ''}${t.titlePath.join(' › ')}`);
  console.log(`Compared ${result.failed} failing and ${result.passed} passing runs from ${result.executions} batch${result.executions === 1 ? '' : 'es'}, under ${result.setting === 'none' ? 'no stress' : result.setting}.`);
  if (result.settings.length > 1) console.log(`Other settings: ${result.settings.filter((s) => s.key !== result.setting).map((s) => `${s.key} (${s.failed} failed, ${s.passed} passed)`).join(', ')}. Pick one with --setting.`);
  if (result.skipped.length) console.log(`Left out: ${result.skipped.length} attempt(s), such as ${result.skipped[0]}.`);
  if (!result.failed || !result.passed) {
    console.log(`\nThere's nothing to compare without both passing and failing runs. Collect more: npx niddy flake repro "${query}".`);
    return;
  }
  // Environments first: an app-level fact means little if every failure ran in one time zone.
  const varying = result.environment.map((e) => e.label);
  if (result.environmentLeads) console.log(`Environment: failures cluster on one: ${result.hypotheses[0].lead.text}. Facts about the app below may follow from it.`);
  else if (varying.length) console.log(`Environment: ${varying.join(', ')} varied, and no value of them tells failing runs from passing ones.`);
  else console.log('Environment: the same in every run.');
  console.log(`\n${report.headline(result)}`);
  const line = (h: (typeof result.hypotheses)[number]) => `${report.evidence(h)} q = ${h.q.toPrecision(2)}; holds in ${h.executionsHolding} of ${result.executions} batch${result.executions === 1 ? '' : 'es'}${h.facts.length > 1 ? `; ${h.facts.length - 1} linked fact${h.facts.length === 2 ? '' : 's'}` : ''}.`;
  const [lead, ...others] = result.hypotheses.slice(0, top);
  if (lead) {
    console.log(line(lead));
    if (lead.confidence !== 'strong' && lead.missing.length) console.log(`Missing for a strong label: ${lead.missing.join('; ')}.`);
  }
  if (others.length) {
    console.log('\nOther hypotheses:');
    for (const [i, h] of others.entries()) {
      console.log(`${i + 2}. ${h.lead.text} [${h.confidence}]`);
      console.log(`   ${line(h)}`);
    }
  }
  if (htmlFile) console.log(`\nA failing run beside a passing one: ${shown(path.resolve(htmlFile))}.`);
}

/** `niddy flake clusters`: tests whose most likely explanation reads the same. */
async function flakeClusters() {
  const repro = await import('./flake/repro.ts');
  const { explain } = await import('./flake/explain.ts');
  const report = await import('./flake/report.ts');
  const outDir = path.resolve(flag('dir', '.niddy'));
  const manifests = repro.readManifests(outDir);
  const results = [];
  const failed = [];
  for (const manifest of manifests) {
    try {
      results.push(explain(outDir, manifest));
    } catch (e) {
      failed.push(`${manifest.test.titlePath.join(' › ')}: ${message(e)}`);
    }
  }
  const history = await import('./flake/history.ts');
  const clusters = report.clusterTests(results);
  // Coverage points each cluster at files: the map named, or the newest one recorded here.
  const mapsDir = path.join(outDir, 'maps');
  const newest = fs.existsSync(mapsDir)
    ? fs
        .readdirSync(mapsDir)
        .filter((f) => f.endsWith('.json.gz'))
        .map((f) => path.join(mapsDir, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
    : undefined;
  const asked = flag('map');
  const mapFile = asked ? path.resolve(asked) : newest;
  const coverage = mapFile ? readMapOrExit(mapFile) : null;
  const flakyIds = new Set([...history.reproHistory(outDir, manifests)].filter(([, h]) => history.reproducedFlaky(h)).map(([id]) => id));
  for (const c of clusters) c.files = coverage ? history.clusterFiles(c, coverage, flakyIds) : null;
  if (rest.includes('--json')) {
    console.log(JSON.stringify({ tests: results.length, map: mapFile ? shown(mapFile) : null, clusters, unexplained: results.filter((r) => !report.isExplanation(r.hypotheses[0])).map((r) => r.test.id), errors: failed }, null, 2));
    return;
  }
  if (!manifests.length) {
    console.log(`niddy flake clusters: no flake manifests in ${shown(path.join(outDir, 'flakes'))}. Collect runs first: npx niddy flake repro <test>.`);
    return;
  }
  console.log(`niddy flake clusters: ${results.length} test${results.length === 1 ? '' : 's'} with runs, ${clusters.reduce((n, c) => n + c.tests.length, 0)} with an explanation, in ${clusters.length} cluster${clusters.length === 1 ? '' : 's'}.`);
  for (const [i, c] of clusters.entries()) {
    console.log(`\n${i + 1}. ${c.signature}`);
    console.log(`   ${c.tests.length} test${c.tests.length === 1 ? '' : 's'}, failing in ${Math.round((c.score / c.tests.length) * 100)}% of runs on average:`);
    for (const test of c.tests) console.log(`   - ${test.title} (${Math.round(test.failureRate * 100)}%, ${test.confidence})`);
    if (c.files) console.log(c.files.length ? `   Files only these tests touch: ${c.files.join(', ')}` : '   No file is touched by these tests and no stable test.');
  }
  if (!coverage) console.log('\nNo coverage map to point clusters at files: record one with npx niddy record, or pass --map <file>.');
  else if (clusters.length && mapFile) console.log(`\nFiles from ${shown(mapFile)}: those every test of a cluster touched and no stable test did.`);
  const unexplained = results.filter((r) => !report.isExplanation(r.hypotheses[0]));
  if (unexplained.length) console.log(`\nNo explanation with enough evidence yet: ${unexplained.map((r) => r.test.titlePath.join(' › ')).join('; ')}.`);
  for (const f of failed) console.log(`Couldn't explain ${f}`);
}

switch (command) {
  case 'map':
    map();
    break;
  case 'record':
    record();
    break;
  case 'select':
    await select();
    break;
  case 'audit':
    await audit();
    break;
  case 'flake':
    if (rest[0] === 'repro') await flakeRepro();
    else if (rest[0] === 'explain') await flakeExplain();
    else if (rest[0] === 'clusters') await flakeClusters();
    else if (rest[0] === 'verify') await flakeVerify();
    else {
      console.error('niddy flake: the subcommands are repro, explain, clusters and verify: npx niddy flake repro <test>, then npx niddy flake explain <test>, npx niddy flake verify <test> to test the explanation, and npx niddy flake clusters across tests.');
      process.exit(1);
    }
    break;
  case 'doctor': {
    const { runDoctor } = await import('./doctor.ts');
    process.exitCode = runDoctor(rest);
    break;
  }
  case undefined:
  case 'help':
  case '--help':
    usage();
    break;
  default:
    console.error(`Unknown command "${command}".\n`);
    usage(1);
}
