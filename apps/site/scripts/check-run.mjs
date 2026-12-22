// Checks `niddy select --run` on the site: niddy runs the site's own suite selectively.
//
//   1. Change src/docs.ts: Playwright runs exactly the tests whose records touched it, plus the
//      @smoke test, and nothing else; the run's records fit the map, so that's all that runs.
//   2. The same change against a map that says it ran on another browser: the selection runs, its
//      records show the browser differs, and niddy runs the whole suite after all.
//
// The expected answers come from the last run's records, read here directly. What ran comes from
// the records the selective run itself wrote.
//
// Run after the site suite. Each pull request is made in a throwaway clone of this repo at HEAD:
// the run's map is saved there as HEAD's, src/docs.ts is edited, the site is built, and
// `niddy select --base HEAD --run` runs from the clone's site.
//
//   node scripts/check-run.mjs [--verbose]   (--verbose prints niddy's output for the docs change)

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const project = path.relative(top, root);

/** The records in a run directory, as `file › title path` keys. */
const readRun = (dir) =>
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
const key = (r) => `${r.test.file} › ${r.test.titlePath.join(' › ')}`;

const records = readRun(path.join(root, '.niddy', 'runs', 'snapshot'));
const everyTest = new Set(records.map(key));
const touchedDocs = new Set(records.filter((r) => r.touched.includes('src/docs.ts') || r.incomplete).map(key));
const smoke = new Set(records.filter((r) => r.test.tags?.includes('@smoke')).map(key));
const expected = new Set([...touchedDocs, ...smoke]);
if (!records.some((r) => r.test.tags?.includes('@smoke'))) throw new Error('The run has no @smoke test, so this check proves less than it says.');

// This check runs inside pull requests in CI: their title and labels mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && !k.startsWith('NIDDY_PR_')));

const problems = [];
const lines = [];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-site-run-'));
try {
  const clone = path.join(tmp, 'repo');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  // The clone has no node_modules; everything resolves from this repo's. A symlink isn't a
  // directory to git, so `node_modules/` in .gitignore misses it.
  fs.symlinkSync(path.join(top, 'node_modules'), path.join(clone, 'node_modules'), 'dir');
  fs.appendFileSync(path.join(clone, '.git', 'info', 'exclude'), '/node_modules\n');
  const app = path.join(clone, project);
  const mapFile = path.join(app, '.niddy', 'maps', `${head}.json.gz`);
  execFileSync(process.execPath, [niddy, 'record', '--run', 'snapshot', '--commit', head, '--out', mapFile], { cwd: root });
  const map = JSON.parse(zlib.gunzipSync(fs.readFileSync(mapFile)).toString('utf8'));

  fs.appendFileSync(path.join(app, 'src', 'docs.ts'), '\n// A change to the docs page.\n');
  execFileSync('npx', ['vite', 'build'], { cwd: app, stdio: 'ignore' });

  /** Runs the selection and gives what ran, by its records, and niddy's output. */
  const runSelection = () => {
    const result = spawnSync(process.execPath, [niddy, 'select', '--base', head, '--run', '--mode', 'selective'], { cwd: app, encoding: 'utf8', env: quietEnv });
    const ran = new Set(readRun(path.join(app, '.niddy', 'runs', 'snapshot')).map(key));
    return { status: result.status, out: `${result.stdout}\n${result.stderr}`, ran };
  };
  const compare = (name, ran, want) => {
    const extra = [...ran].filter((k) => !want.has(k));
    const missing = [...want].filter((k) => !ran.has(k));
    if (extra.length) problems.push(`${name}: ran more than expected: ${extra.join('; ')}`);
    if (missing.length) problems.push(`${name}: didn't run ${missing.join('; ')}`);
  };

  // 1. The docs page.
  const docs = runSelection();
  if (docs.status !== 0) problems.push(`a docs change: niddy exited with ${docs.status}:\n${docs.out}`);
  if (docs.out.includes("the map doesn't fit")) problems.push(`a docs change: niddy thought the map didn't fit:\n${docs.out}`);
  compare('a docs change', docs.ran, expected);
  if (process.argv.includes('--verbose')) console.log(docs.out);
  lines.push(`Changing src/docs.ts runs ${docs.ran.size} of ${everyTest.size} tests: the ${touchedDocs.size} its records link to it, and the @smoke test.`);

  // 2. A map from another browser.
  map.meta.browserVersion = '1.0.0.0';
  fs.writeFileSync(mapFile, zlib.gzipSync(JSON.stringify(map)));
  const otherBrowser = runSelection();
  if (otherBrowser.status !== 0) problems.push(`a map from another browser: niddy exited with ${otherBrowser.status}:\n${otherBrowser.out}`);
  if (!/The map ran on browser 1\.0\.0\.0, and these tests ran on \S+ \[map-browser\]/.test(otherBrowser.out)) {
    problems.push(`a map from another browser: niddy didn't say the browser differs:\n${otherBrowser.out}`);
  }
  compare('a map from another browser', otherBrowser.ran, everyTest);
  lines.push(`Against a map from another browser, the selection's records show it, and all ${otherBrowser.ran.size} tests run.`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`niddy select --run is wrong on the site:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(lines.join('\n'));
