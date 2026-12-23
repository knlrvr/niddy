// Runs `niddy map` and `niddy record` on hand-written records: one test with a failed attempt and a passing retry,
// and one test that passed first time.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendToLedger, lineHash } from '../src/audit.ts';
import { sampledForAudit } from '../src/sampling.ts';
import { readMap } from '../src/coverage-map.ts';

const cli = fileURLToPath(new URL('../bin/niddy.mjs', import.meta.url));
const repoModules = fileURLToPath(new URL('../../../node_modules', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-cli-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The Playwright the records say ran them: the installed one, so a map built from them matches.
const playwrightVersion = (JSON.parse(fs.readFileSync(path.join(repoModules, '@playwright', 'test', 'package.json'), 'utf8')) as { version: string }).version;

function record(id: string, title: string, retry: number, status: string, touched: string[]) {
  return {
    schema: 2,
    run: 'lab',
    mode: 'snapshot',
    test: { id, file: 'tests/cart.spec.ts', title, titlePath: [title], project: '' },
    attempt: { retry, repeatEachIndex: 0, status, durationMs: 10, worker: retry, parallelIndex: 0, shard: null, earlierTestsInWorker: [] },
    incomplete: false,
    executed: touched,
    evaluated: [],
    touched,
    unmappedScripts: [],
    errors: [],
    env: { playwright: playwrightVersion, browser: '140.0.0.0' },
  };
}

const runDir = path.join(dir, 'runs', 'lab');
fs.mkdirSync(runDir, { recursive: true });
const records = [
  record('t-flaky', 'adds a reel', 0, 'failed', ['src/cart.ts', 'src/price.ts']),
  record('t-flaky', 'adds a reel', 1, 'passed', ['src/cart.ts', 'src/price.ts']),
  record('t-steady', 'shows the total', 0, 'passed', ['src/cart.ts']),
];
records.forEach((r, i) => fs.writeFileSync(path.join(runDir, `${i}.json`), JSON.stringify(r)));

test('niddy map lists every attempt but counts each test once', () => {
  const out = spawnSync(process.execPath, [cli, 'map', '--dir', dir], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /2 tests \(3 attempts\), 2 source files/);
  assert.match(out.stdout, /adds a reel {2}\(retry 0: failed\)/);
  assert.match(out.stdout, /adds a reel {2}\(retry 1: passed\)/);
  // src/cart.ts was touched by three attempts of two tests.
  assert.match(out.stdout, /^ +2 {2}src\/cart\.ts$/m);
  assert.match(out.stdout, /^ +1 {2}src\/price\.ts$/m);
});

test('niddy record writes a map that niddy map reads back with the same tests and files', () => {
  const out = path.join(dir, 'maps', 'test.json.gz');
  const recorded = spawnSync(process.execPath, [cli, 'record', '--dir', dir, '--commit', 'c0ffee', '--repo', 'example/repo', '--out', out], { encoding: 'utf8' });
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.match(recorded.stdout, /2 tests and 2 source files from run "lab"/);

  const fromRun = spawnSync(process.execPath, [cli, 'map', '--dir', dir, '--json'], { encoding: 'utf8' });
  const fromMap = spawnSync(process.execPath, [cli, 'map', '--map', out, '--json'], { encoding: 'utf8' });
  assert.equal(fromMap.status, 0, fromMap.stderr);
  assert.deepEqual(JSON.parse(fromMap.stdout), JSON.parse(fromRun.stdout));
  assert.deepEqual(JSON.parse(fromMap.stdout).files, { 'src/cart.ts': ['t-flaky', 't-steady'], 'src/price.ts': ['t-flaky'] });
});

test('niddy record names the map after the current commit, and notes uncommitted changes', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-git-'));
  try {
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
    fs.writeFileSync(path.join(repo, 'package-lock.json'), '{}');
    fs.writeFileSync(path.join(repo, 'vite.config.ts'), 'export default {};');
    git('add', '.');
    git('commit', '-qm', 'first');
    git('remote', 'add', 'origin', 'https://user:secret@example.com/owner/repo.git');
    const head = git('rev-parse', 'HEAD').stdout.trim();
    fs.cpSync(path.join(dir, 'runs'), path.join(repo, '.niddy', 'runs'), { recursive: true });

    // .niddy itself is untracked here, so the tree counts as changed.
    const env = { ...process.env, GITHUB_REPOSITORY: '' };
    const run = spawnSync(process.execPath, [cli, 'record', '--build-env', 'BUILD_FLAVOR', '--build-input', '.env'], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...env, BUILD_FLAVOR: 'secret-flavor' },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /uncommitted changes/);
    const shown = spawnSync(process.execPath, [cli, 'map', '--map', path.join(repo, '.niddy', 'maps', `${head}.json.gz`)], { cwd: repo, encoding: 'utf8' });
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, new RegExp(`commit ${head.slice(0, 12)} \\(uncommitted changes\\), 2 tests`));

    const meta = readMap(path.join(repo, '.niddy', 'maps', `${head}.json.gz`)).meta;
    assert.equal(meta.repository, 'example.com/owner/repo');
    assert.equal(meta.dirty, true);
    assert.equal(meta.lockfile?.path, 'package-lock.json');
    assert.deepEqual(Object.keys(meta.build?.inputs ?? {}), ['env:BUILD_FLAVOR', 'file:.env', 'file:vite.config.ts']);
    assert.equal(meta.build?.inputs['file:.env'], 'missing');
    assert.match(run.stdout, /Build fingerprint [0-9a-f]{12} from 3 inputs; lockfile package-lock\.json\./);
    assert.ok(!fs.readFileSync(path.join(repo, '.niddy', 'maps', `${head}.json.gz`)).includes('secret-flavor'));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

// Pull request numbers the default 10% audit share does and doesn't sample.
const sampledPullRequest = Array.from({ length: 1000 }, (_, i) => i + 1).find((n) => sampledForAudit(n, 0.1))!;
const unsampledPullRequest = Array.from({ length: 1000 }, (_, i) => i + 1).find((n) => !sampledForAudit(n, 0.1))!;

// This suite runs inside pull requests in CI, so a real title or label mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && !k.startsWith('NIDDY_PR_')));

/**
 * A git repo holding a Playwright project with src/cart.ts and src/price.ts (the files the
 * records touch) and one test, committed. The repo's node_modules resolve Playwright, so select
 * can list the suite.
 */
function selectRepo(
  playwrightConfig = "export default { testDir: 'tests' };\n",
  price = 'price',
  spec = "import { test } from '@playwright/test';\ntest('adds a reel', () => {});\n",
) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-select-'));
  const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.niddy/\nnode_modules\ntest-results/\n');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart');
  fs.writeFileSync(path.join(repo, 'src', 'price.ts'), price);
  fs.symlinkSync(repoModules, path.join(repo, 'node_modules'), 'dir');
  fs.writeFileSync(path.join(repo, 'package.json'), '{ "type": "module" }');
  fs.writeFileSync(path.join(repo, 'playwright.config.ts'), playwrightConfig);
  fs.mkdirSync(path.join(repo, 'tests'));
  fs.writeFileSync(path.join(repo, 'tests', 'cart.spec.ts'), spec);
  git('add', '.');
  git('commit', '-qm', 'first');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  const select = (...args: string[]) => spawnSync(process.execPath, [cli, 'select', ...args], { cwd: repo, encoding: 'utf8', env: quietEnv });
  const recordRun = () => {
    fs.cpSync(path.join(dir, 'runs'), path.join(repo, '.niddy', 'runs'), { recursive: true });
    assert.equal(spawnSync(process.execPath, [cli, 'record'], { cwd: repo, encoding: 'utf8' }).status, 0);
  };
  return { repo, git, head, select, recordRun };
}

test('niddy select lists the tests a change touched, with reasons, and runs everything without a map', () => {
  const { repo, git, head, select, recordRun } = selectRepo();
  try {

    const usage = select();
    assert.equal(usage.status, 1);
    assert.match(usage.stderr, /niddy select: pass --base <branch>/);

    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), 'price 2');
    const noMap = select('--base', 'HEAD');
    assert.equal(noMap.status, 0, noMap.stderr);
    assert.match(noMap.stdout, /Run every test:\n {2}- No readable map in \.niddy\/maps.*\[no-map\]/);

    recordRun();
    const text = select('--base', 'HEAD');
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, new RegExp(`against HEAD, map of ${head.slice(0, 12)} \\(the merge base\\)`));
    assert.match(text.stdout, /1 of 2 tests selected\./);
    // Shadow mode, the default, runs everything; the map's durations say what selection would avoid.
    assert.match(text.stdout, /Selective mode would avoid 10 ms of 20 ms of test time\.\nWall-clock time isn't estimated until the ledger has 10 timed full runs; it has 0\./);
    assert.match(select('--base', 'HEAD', '--mode', 'selective').stdout, /Test time avoided: 10 ms of 20 ms of test time\./);
    assert.match(text.stdout, /tests\/cart\.spec\.ts\n {2}adds a reel\n {6}touched src\/price\.ts \(modified\)/);

    const json = JSON.parse(select('--base', 'HEAD', '--json').stdout);
    assert.deepEqual(json.tests.map((t: { id: string }) => t.id), ['t-flaky']);
    assert.deepEqual(json.changes.map((c: { path: string }) => c.path), ['src/price.ts']);
    assert.equal(json.map.commit, head);

    // --timings names every step in the order it ran, with the time since the process started.
    const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-timings-'));
    const timed = select('--base', 'HEAD', '--timings', '--report', path.join(reportDir, 'r.md'));
    fs.rmSync(reportDir, { recursive: true, force: true });
    assert.equal(timed.status, 0, timed.stderr);
    const line = /niddy select: took (\d+) ms: (.*)\./.exec(timed.stderr);
    assert.ok(line, timed.stderr);
    const steps = line[2].split(', ').map((s) => /^(.+) (\d+) ms$/.exec(s)!);
    assert.deepEqual(
      steps.map((s) => s[1]),
      ['config', 'map lookup', 'import scan', 'changed files', 'workspace', 'rules', 'overrides', 'compatibility', 'browser checks', 'suite structure', 'ledger', 'report'],
    );
    assert.ok(steps.reduce((sum, s) => sum + Number(s[2]), 0) <= Number(line[1]) + steps.length);
    assert.doesNotMatch(select('--base', 'HEAD').stderr, /took/);

    // A build environment variable that differs from the map's: no file in the diff shows it, so
    // only the map's build fingerprint can tell.
    const withFlavor = (flavor: string, ...args: string[]) =>
      spawnSync(process.execPath, [cli, ...args], { cwd: repo, encoding: 'utf8', env: { ...quietEnv, BUILD_FLAVOR: flavor } });
    assert.equal(withFlavor('trial', 'record', '--build-env', 'BUILD_FLAVOR').status, 0);
    assert.deepEqual(JSON.parse(withFlavor('trial', 'select', '--base', 'HEAD', '--json').stdout).runAll, []);
    const otherFlavor = withFlavor('full', 'select', '--base', 'HEAD');
    assert.equal(otherFlavor.status, 0, otherFlavor.stderr);
    assert.match(otherFlavor.stdout, /Run all 2 tests:\n {2}- The build doesn't match the one the map ran against: the BUILD_FLAVOR environment variable changed \[map-build\]/);
    assert.equal(spawnSync(process.execPath, [cli, 'record'], { cwd: repo, encoding: 'utf8' }).status, 0);

    // A Playwright config that fails to load: the suite can't be listed, so everything runs.
    fs.writeFileSync(path.join(repo, 'playwright.config.ts'), "throw new Error('broken config');\n");
    git('commit', '-qam', 'broken config');
    fs.renameSync(path.join(repo, '.niddy', 'maps', `${head}.json.gz`), path.join(repo, '.niddy', 'maps', `${git('rev-parse', 'HEAD').stdout.trim()}.json.gz`));
    const unlisted = JSON.parse(select('--base', 'HEAD', '--json').stdout);
    assert.deepEqual(unlisted.runAll.map((r: { rule: string }) => r.rule), ['no-listing']);
    assert.match(unlisted.runAll[0].reason, /broken config/);
    assert.deepEqual(unlisted.tests, []);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('niddy select runs every Firefox test when a changed file branches on the browser, now or at the map', () => {
  const config = "export default { testDir: 'tests', projects: [{ name: 'chromium' }, { name: 'firefox', use: { browserName: 'firefox' } }] };\n";
  const { repo, select, recordRun } = selectRepo(config, 'export const safari = /Safari/.test(navigator.userAgent);\n');
  try {
    recordRun();
    const firefoxTests = (s: { tests: { project: string; reasons: string[] }[] }) => s.tests.filter((t) => t.project === 'firefox');

    // Taking the check out: the map's commit had it.
    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), 'export const safari = false;\n');
    const removed = JSON.parse(select('--base', 'HEAD', '--json').stdout);
    assert.deepEqual(removed.runAll, []);
    assert.deepEqual(firefoxTests(removed).map((t) => t.reasons), [['src/price.ts (modified) branched on the browser before this change: it reads navigator.userAgent']]);

    // Putting one in, or changing one: the working tree has it.
    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), "export const safari = navigator.vendor === 'Apple Computer, Inc.';\n");
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), "export const prefixed = 'webkitRequestFullscreen' in document.body;\n");
    const added = JSON.parse(select('--base', 'HEAD', '--json').stdout);
    assert.deepEqual(firefoxTests(added).map((t) => t.reasons), [
      [
        'src/cart.ts (modified) branches on the browser: it uses webkitRequestFullscreen',
        'src/price.ts (modified) branches on the browser: it reads navigator.vendor',
      ],
    ]);

    // A change only to a file that has never had a browser check: no Firefox test.
    spawnSync('git', ['checkout', '-q', '--', 'src/price.ts'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart 2');
    assert.deepEqual(firefoxTests(JSON.parse(select('--base', 'HEAD', '--json').stdout)), []);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('niddy select runs everything when a commit on the branch or the pull request asks for it', () => {
  const { repo, git, head, select, recordRun } = selectRepo();
  try {
    recordRun();
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart 2');
    git('commit', '-qam', 'change the cart');
    const plain = JSON.parse(select('--base', head, '--json').stdout);
    assert.deepEqual(plain.runAll, []);
    assert.equal(plain.tests.length, 2);

    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), 'price 2');
    git('commit', '-qam', 'change the price\n\n[run-all] to be safe');
    const marked = git('rev-parse', 'HEAD').stdout.trim();
    const byCommit = JSON.parse(select('--base', head, '--json').stdout);
    assert.deepEqual(byCommit.runAll, [{ rule: 'override', reason: `Commit ${marked.slice(0, 12)} has [run-all] in its message` }]);

    const byLabel = spawnSync(process.execPath, [cli, 'select', '--base', `${head}`], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...quietEnv, NIDDY_PR_LABELS: '["deps","niddy: run-all"]', NIDDY_PR_TITLE: 'Tidy up' },
    });
    assert.equal(byLabel.status, 0, byLabel.stderr);
    assert.match(byLabel.stdout, /Run all 2 tests:\n {2}- Commit \w{12} has \[run-all\] in its message \[override\]\n {2}- The pull request has the "niddy: run-all" label \[override\]/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('niddy select --run runs the selection with Playwright and exits with its code', () => {
  // The records' two tests: adds a reel touched cart.ts and price.ts, shows the total only cart.ts.
  const spec = `import { test } from '@playwright/test';
test('adds a reel', () => {});
test('shows the total', () => { throw new Error('the total is wrong'); });
`;
  const { repo, select, recordRun } = selectRepo(undefined, undefined, spec);
  try {
    recordRun();
    assert.match(select('--base', 'HEAD', '--mode', 'selective', '--run', '--json').stderr, /can't be combined with --json/);

    const unchanged = select('--base', 'HEAD', '--mode', 'selective', '--run');
    assert.equal(unchanged.status, 0, unchanged.stderr);
    assert.match(unchanged.stdout, /nothing to run/);

    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), 'price 2');
    const passing = select('--base', 'HEAD', '--mode', 'selective', '--run');
    assert.equal(passing.status, 0, passing.stdout + passing.stderr);
    assert.match(passing.stdout, /running 1 test\(s\) and 0 whole file\(s\), listed in \.niddy\/test-list\.txt/);
    assert.match(passing.stdout, /1 passed/);
    assert.match(fs.readFileSync(path.join(repo, '.niddy', 'test-list.txt'), 'utf8'), /^cart\.spec\.ts › adds a reel$/m);

    // Arguments after -- go to Playwright: here, list the tests instead of running them.
    const listed = select('--base', 'HEAD', '--mode', 'selective', '--run', '--', '--list');
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /Total: 1 test in 1 file/);

    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart 2');
    const failing = select('--base', 'HEAD', '--mode', 'selective', '--run');
    assert.equal(failing.status, 1);
    assert.match(failing.stdout, /1 failed[\s\S]*1 passed/);

    fs.writeFileSync(path.join(repo, 'package.json'), '{ "type": "module", "description": "a dependency change" }');
    const everything = select('--base', 'HEAD', '--mode', 'selective', '--run');
    assert.match(everything.stdout, /running the whole suite/);
    assert.match(everything.stdout, /1 failed[\s\S]*1 passed/);

    // Shadow mode, the default: the selection is worked out and shown, and the whole suite runs.
    spawnSync('git', ['checkout', '-q', '--', 'package.json'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart');
    const shadow = select('--base', 'HEAD', '--run');
    assert.match(shadow.stdout, /1 of 2 tests selected\.[\s\S]*Shadow mode: the whole suite runs, and the selection is what selective mode would have run\./);
    assert.doesNotMatch(shadow.stdout, /listed in/);
    assert.match(shadow.stdout, /1 failed[\s\S]*1 passed/);
    assert.equal(JSON.parse(select('--base', 'HEAD', '--json').stdout).plan.mode, 'shadow');

    // Selective mode on pull requests: a sampled one runs everything, the others their selection.
    const share = (pr: string) => select('--base', 'HEAD', '--mode', 'selective', '--pr', pr, '--run');
    const sampled = share(String(sampledPullRequest));
    assert.match(sampled.stdout, new RegExp(`pull request #${sampledPullRequest} is in the 10% sampled for audit, so the whole suite runs`));
    assert.match(sampled.stdout, /1 failed[\s\S]*1 passed/);
    const unsampled = share(String(unsampledPullRequest));
    assert.match(unsampled.stdout, /isn't in the 10% sampled for audit, so the selection runs[\s\S]*running 1 test\(s\)/);
    assert.match(select('--base', 'HEAD', '--mode', 'everything').stderr, /--mode takes shadow or selective, not "everything"/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('niddy audit adds a line per audit to the ledger and never changes one already there', () => {
  const { repo, head, recordRun } = selectRepo();
  try {
    recordRun();
    // A full-suite run on the branch: the test the change doesn't touch fails.
    const runDir = path.join(repo, '.niddy', 'runs', 'full');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, '0.json'), JSON.stringify(record('t-flaky', 'adds a reel', 0, 'passed', ['src/cart.ts', 'src/price.ts'])));
    fs.writeFileSync(path.join(runDir, '1.json'), JSON.stringify(record('t-steady', 'shows the total', 0, 'failed', ['src/cart.ts'])));
    const ledger = path.join(repo, '.niddy', 'audit', 'ledger.jsonl');
    const audit = (env: NodeJS.ProcessEnv = {}, ...args: string[]) =>
      spawnSync(process.execPath, [cli, 'audit', '--base', 'HEAD', '--run', 'full', ...args], { cwd: repo, encoding: 'utf8', env: { ...quietEnv, ...env } });

    fs.writeFileSync(path.join(repo, 'src', 'price.ts'), 'price 2');
    const first = audit();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /2 tests, 1 failed, 0 flaky\. Against HEAD, niddy would have run 1 test\(s\) and 0 whole file\(s\)\./);
    assert.match(first.stdout, /1 raw miss\(es\), failures in tests niddy would have skipped:\n {2}tests\/cart\.spec\.ts › shows the total: failed\. Unclear: main has only 0 earlier main runs of this test, fewer than 5\./);
    assert.match(first.stdout, /Ledger: 1 raw miss across 1 audit \(0 likely flaky, 0 likely regression, 1 unclear\)\./);
    assert.match(first.stdout, /The tests niddy would have skipped took 10 ms of 20 ms of test time\./);
    assert.match(first.stdout, /Added to \.niddy\/audit\/ledger\.jsonl and \.niddy\/audit\/classifications\.jsonl/);
    const classifications = path.join(repo, '.niddy', 'audit', 'classifications.jsonl');
    const written = fs.readFileSync(ledger, 'utf8');

    // A later audit of a pull request, and one where the change reaches the failing test too.
    assert.equal(audit({ NIDDY_PR_NUMBER: '12' }).status, 0);
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart 2');
    const later = audit();
    assert.equal(later.status, 0, later.stderr);
    assert.match(later.stdout, /0 raw misses\./);
    // The raw count stays, with each miss's label beside it.
    assert.match(later.stdout, /Ledger: 2 raw misses across 3 audits \(0 likely flaky, 0 likely regression, 2 unclear\)\./);
    // Every audit would have skipped a test, and two of the three had a miss.
    assert.match(later.stdout, /Miss rate: 2 of 3 audits where niddy would have skipped tests had a raw miss; 95% upper bound 98\.3%\./);
    assert.match(later.stdout, /Fallback: the whole suite in 0 of 3 audits \(0\.00%\)\./);

    const text = fs.readFileSync(ledger, 'utf8');
    assert.ok(text.startsWith(written), 'the first line is unchanged');
    const entries = text.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(
      entries.map((e) => [e.commit, e.mapCommit, e.pullRequest, e.selection.tests, e.misses.map((m: { id: string }) => m.id)]),
      [
        [head, head, null, ['t-flaky'], ['t-steady']],
        [head, head, 12, ['t-flaky'], ['t-steady']],
        [head, head, null, ['t-flaky', 't-steady'], []],
      ],
    );
    assert.deepEqual(entries[0].suite, { tests: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 });
    assert.deepEqual(entries[0].results, { 't-flaky': 'passed', 't-steady': 'failed' });
    // These records are from before start times were kept, so wall-clock time is unknown.
    assert.deepEqual(entries[0].time, { testMs: 20, wallMs: null, avoidedMs: 10 });
    // The labels are in their own file, each naming its ledger line; the ledger's misses are untouched.
    const labels = fs.readFileSync(classifications, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const ledgerLines = text.trim().split('\n');
    assert.deepEqual(
      labels.map((c) => [c.test, c.label, c.evidence.mainRuns]),
      [
        ['t-steady', 'unclear', 0],
        ['t-steady', 'unclear', 1],
      ],
    );
    assert.equal(labels[1].ledgerLine, lineHash(ledgerLines[1]));
    assert.ok(!ledgerLines.some((l) => l.includes('unclear')));

    // Erasing the first audit's miss by hand: the next audit refuses and leaves the file alone.
    const tampered = text.replace('"misses":[{"id":"t-steady"', '"misses":[{"id":"t-other"');
    fs.writeFileSync(ledger, tampered);
    const refused = audit();
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /won't add to a ledger that was changed\. .*line 2, doesn't follow line 1: line 1 was changed/);
    assert.equal(fs.readFileSync(ledger, 'utf8'), tampered);

    // An edited label stops the next audit the same way, before the ledger gets a line.
    fs.writeFileSync(ledger, text);
    const labelsText = fs.readFileSync(classifications, 'utf8');
    fs.writeFileSync(classifications, labelsText.replace('"label":"unclear"', '"label":"likely flaky"'));
    assert.equal(audit().status, 1);
    assert.equal(fs.readFileSync(ledger, 'utf8'), text);

    // A dependency change: niddy would have run everything, which counts as a fallback and not
    // as a trial for the miss rate.
    fs.writeFileSync(classifications, labelsText);
    fs.writeFileSync(path.join(repo, 'package.json'), '{ "type": "module", "description": "a dependency change" }');
    const fallback = audit();
    assert.equal(fallback.status, 0, fallback.stderr);
    assert.match(fallback.stdout, /niddy would have run the whole suite \(dependencies\)\./);
    assert.match(fallback.stdout, /Miss rate: 2 of 3 audits where niddy would have skipped tests had a raw miss; 95% upper bound 98\.3%\./);
    assert.match(fallback.stdout, /Fallback: the whole suite in 1 of 4 audits \(25\.0%\): dependencies 1\./);

    // Ten timed full runs in the ledger, with wall-clock a quarter of test time: select estimates it.
    const timed = JSON.parse(fs.readFileSync(ledger, 'utf8').trim().split('\n').at(-1)!);
    for (let i = 0; i < 10; i++) {
      const { prev: _, ...line } = timed;
      appendToLedger(ledger, { ...line, time: { testMs: 4000, wallMs: 1000, avoidedMs: 0 } });
    }
    fs.writeFileSync(path.join(repo, 'package.json'), '{ "type": "module" }');
    spawnSync('git', ['checkout', '-q', '--', 'package.json'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'src', 'cart.ts'), 'cart');
    const estimated = spawnSync(process.execPath, [cli, 'select', '--base', 'HEAD', '--mode', 'selective'], { cwd: repo, encoding: 'utf8', env: quietEnv });
    assert.match(estimated.stdout, /Test time avoided: 10 ms of 20 ms of test time\.\nThat's about 3 ms of wall-clock time, from the median ratio of wall-clock to test time \(0\.25\) in 10 full runs\./);

    // The pull request report, from the same selection and the ledger: the ten timed lines
    // above copied the fallback audit, so 3 of 14 audits would have skipped tests.
    const reportFile = path.join(repo, 'report', 'niddy.md');
    const reported = spawnSync(process.execPath, [cli, 'select', '--base', 'HEAD', '--mode', 'selective', '--pr', String(unsampledPullRequest), '--report', 'report/niddy.md', '--report', 'report/niddy.html'], { cwd: repo, encoding: 'utf8', env: quietEnv });
    assert.equal(reported.status, 0, reported.stderr);
    assert.match(reported.stdout, /Wrote the pull request report to report\/niddy\.md\./, reported.stderr);
    const report = fs.readFileSync(reportFile, 'utf8');
    assert.match(report, /^## niddy: 1 of 2 tests selected\n/);
    assert.match(report, /isn't in the 10% sampled for audit, so the selection runs\./);
    assert.match(report, /\| Audit \| 2 raw misses across 3 audits where niddy would have skipped tests \(95% upper bound on the miss rate: 98\.3%\) \|/);
    assert.match(report, /\| Misses by label \| 0 likely flaky, 0 likely regression, 2 unclear \|/);
    assert.match(report, /\| Fallback \| the whole suite in 11 of 14 audits \(78\.6%\): dependencies 11 \|/);
    assert.match(report, /\| `tests\/cart\.spec\.ts` › adds a reel \| touched src\/price\.ts \(modified\) \|/);
    assert.match(report, /### Skipped \(1\)[\s\S]*- `tests\/cart\.spec\.ts` › shows the total/);
    // The same report as one HTML page, from the second --report.
    assert.match(reported.stdout, /Wrote the pull request report to report\/niddy\.html, as one HTML page\./);
    const page = fs.readFileSync(path.join(repo, 'report', 'niddy.html'), 'utf8');
    assert.match(page, /^<!DOCTYPE html>/);
    assert.match(page, /<h1>niddy: 1 of 2 tests selected<\/h1>/);
    assert.match(page, /<th scope="row">Audit<\/th><td>2 raw misses across 3 audits where niddy would have skipped tests \(95% upper bound on the miss rate: 98\.3%\)<\/td>/);

    // In selective mode, a pull request that wasn't sampled ran only its selection: nothing to audit.
    const before = fs.readFileSync(ledger, 'utf8');
    const skipped = audit({ NIDDY_PR_NUMBER: String(unsampledPullRequest) }, '--mode', 'selective');
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.match(skipped.stdout, /isn't in the 10% sampled for audit, so the selection runs, which isn't a full run to audit\. Nothing added to the ledger\./);
    assert.equal(audit({ NIDDY_PR_NUMBER: String(sampledPullRequest) }, '--mode', 'selective').status, 0);
    assert.equal(fs.readFileSync(ledger, 'utf8').split('\n').length, before.split('\n').length + 1);

    assert.match(spawnSync(process.execPath, [cli, 'audit', '--base', 'HEAD', '--run', 'full', '--pr', 'x'], { cwd: repo, encoding: 'utf8', env: quietEnv }).stderr, /--pr takes a pull request number/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
