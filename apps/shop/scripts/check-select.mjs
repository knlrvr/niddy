// Checks `niddy select` on the storefront with eleven pull requests. The expected answers come
// from the run's records and a plain reading of the test files, never through niddy's own code.
//
//   1. Change the cart total (src/lib/totals.ts): the tests whose records touched it (including
//      every one tests/expected.json says by hand must touch it), the @smoke tests, and what they
//      depend on: cart.spec.ts runs whole for its beforeAll/afterAll hooks, and the setup project
//      runs because chromium depends on it.
//   2. Edit only the README: the @smoke tests and the setup project, nothing else.
//   3. Move the free-shipping threshold into a new file that totals.ts imports: the same as 1,
//      linked through totals.ts.
//   4. Edit the shared test helpers (tests/helpers.ts): every test file that imports them, whole.
//   5. Change src/lib/returns.ts, which only the first test of the serial group "a return, start
//      to finish" touched: the whole group.
//   6. Change src/components/size-guide-button.tsx, which only one test in catalog.spec.ts
//      touched: the whole file, for its beforeAll hook.
//   7. Edit an API route: everything, by the server-code rule.
//   8. Edit next.config.ts: everything, because the build no longer matches the map's (as well as
//      by the build-config rule).
//
// Every other pull request must keep the map: the build, lockfile and versions still match.
//
// The last two run with a config that adds Firefox and WebKit projects to the suite, which niddy
// can't record (selection only lists the suite, so neither browser has to be installed):
//
//   9. Change the cart total again: the same tests as 1, and each of them in Firefox and WebKit.
//  10. Add a user-agent check to src/lib/totals.ts: every test in Firefox and WebKit.
//
//  11. Edit only the README, on a pull request labelled `niddy: run-all`: everything, by override.
//
// Run after the suite. The pull requests are made in a throwaway clone of this repo at HEAD, so
// the working tree here is never touched: the run's map is saved there as HEAD's, the files are
// edited, and `niddy select --base HEAD` runs from the clone's storefront.
//
//   node scripts/check-select.mjs

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const project = path.relative(top, root);

// The run's records, read directly.
const runDir = path.join(root, '.niddy', 'runs', 'snapshot');
const records = fs
  .readdirSync(runDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
const titleOf = new Map(records.map((r) => [r.test.id, r.test.titlePath.join(' › ')]));
const ids = (pick) => new Set(records.filter(pick).map((r) => r.test.id));
const smoke = ids((r) => r.test.tags?.includes('@smoke'));
const setup = ids((r) => r.test.project === 'setup');

// The test files, read as text: which run whole, which hold serial groups, which import the helpers.
const testText = Object.fromEntries(
  fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.ts')).map((f) => [`tests/${f}`, fs.readFileSync(path.join(root, 'tests', f), 'utf8')]),
);
const wholeFiles = Object.keys(testText).filter((f) => /\.(beforeAll|afterAll)\(|mode: 'serial'|scope: 'worker'/.test(testText[f]));
const serialGroups = Object.entries(testText).flatMap(([file, text]) => [...text.matchAll(/test\.describe\.serial\('([^']+)'/g)].map((m) => ({ file, title: m[1] })));
const helperUsers = Object.keys(testText).filter((f) => /from '\.\/helpers'/.test(testText[f])).sort();

/** The tests a selection of `picked` test IDs must run, grown the way the rules say, as IDs. */
function expectedRun(picked) {
  const run = new Set(picked);
  for (const id of picked) {
    const r = records.find((x) => x.test.id === id);
    if (wholeFiles.includes(r.test.file)) for (const x of records) if (x.test.file === r.test.file) run.add(x.test.id);
    const group = serialGroups.find((g) => g.file === r.test.file && g.title === r.test.titlePath[0]);
    if (group) for (const x of records) if (x.test.file === group.file && x.test.titlePath[0] === group.title) run.add(x.test.id);
  }
  if ([...run].some((id) => !setup.has(id))) for (const id of setup) run.add(id);
  return run;
}
/** What a selection runs, as test IDs: its tests, and every test in its whole files. */
const actualRun = (s) => new Set([...s.tests.map((t) => t.id), ...records.filter((r) => s.files.some((f) => f.file === r.test.file)).map((r) => r.test.id)]);
const touching = (file) => ids((r) => r.touched.includes(file) || r.incomplete);
const union = (...sets) => new Set(sets.flatMap((s) => [...s]));

const problems = [];
const lines = [];
/** Compares a selection with the expected run, naming what's extra or missing. */
function expectRun(name, s, expected) {
  if (s.runAll.length) return problems.push(`${name}: ran everything: ${s.runAll.map((r) => r.reason).join('; ')}`);
  const got = actualRun(s);
  const extra = [...got].filter((id) => !expected.has(id));
  const missing = [...expected].filter((id) => !got.has(id));
  if (extra.length) problems.push(`${name}: selected more than expected: ${extra.map((id) => titleOf.get(id)).join('; ')}`);
  if (missing.length) problems.push(`${name}: missed ${missing.map((id) => titleOf.get(id)).join('; ')}`);
  return got.size;
}

// This check runs inside pull requests in CI: their title and labels mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && !k.startsWith('NIDDY_PR_')));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-shop-select-'));
const results = {};
try {
  const clone = path.join(tmp, 'repo');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  const app = path.join(clone, project);
  execFileSync(process.execPath, [niddy, 'record', '--commit', head, '--out', path.join(app, '.niddy', 'maps', `${head}.json.gz`)], { cwd: root });
  // The clone has no node_modules; Playwright and niddy resolve from this repo's.
  // A symlink isn't a directory to git, so `node_modules/` in .gitignore misses it.
  fs.symlinkSync(path.join(top, 'node_modules'), path.join(clone, 'node_modules'), 'dir');
  fs.appendFileSync(path.join(clone, '.git', 'info', 'exclude'), `/node_modules\n/${project}/playwright.browsers.config.ts\n`);
  // The storefront's config with Firefox and WebKit projects, which depend on setup as chromium does.
  fs.writeFileSync(
    path.join(app, 'playwright.browsers.config.ts'),
    `import { devices } from '@playwright/test';
import base from './playwright.config';
export default {
  ...base,
  projects: [
    ...base.projects!,
    { name: 'firefox', use: devices['Desktop Firefox'], dependencies: ['setup'] },
    { name: 'webkit', use: devices['Desktop Safari'], dependencies: ['setup'] },
  ],
};
`,
  );

  /** Starts from HEAD, applies `edit`, and selects. */
  const pullRequest = (edit, args = [], env = {}) => {
    execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
    execFileSync('git', ['-C', clone, 'clean', '-qfd', '--', project]);
    edit(app);
    return JSON.parse(execFileSync(process.execPath, [niddy, 'select', '--base', head, '--json', ...args], { cwd: app, encoding: 'utf8', env: { ...quietEnv, ...env } }));
  };
  const totals = 'src/lib/totals.ts';
  const before = fs.readFileSync(path.join(app, totals), 'utf8');
  if (!before.includes('subtotal >= 100')) throw new Error(`${totals} no longer has the line this check edits.`);

  results.totals = pullRequest((a) => fs.writeFileSync(path.join(a, totals), before.replace('subtotal >= 100', 'subtotal >= 120')));
  results.readme = pullRequest((a) => fs.appendFileSync(path.join(a, 'README.md'), '\nA line of docs.\n'));
  results.newFile = pullRequest((a) => {
    fs.writeFileSync(path.join(a, 'src/lib/free-shipping.ts'), 'export const FREE_SHIPPING_FROM = 100;\n');
    fs.writeFileSync(path.join(a, totals), `import { FREE_SHIPPING_FROM } from './free-shipping';\n${before.replace('subtotal >= 100', 'subtotal >= FREE_SHIPPING_FROM')}`);
  });
  results.helpers = pullRequest((a) => fs.appendFileSync(path.join(a, 'tests/helpers.ts'), '\n// A helper change.\n'));
  results.serial = pullRequest((a) => fs.appendFileSync(path.join(a, 'src/lib/returns.ts'), '\n// A change.\n'));
  results.beforeAll = pullRequest((a) => fs.appendFileSync(path.join(a, 'src/components/size-guide-button.tsx'), '\n// A change.\n'));
  results.route = pullRequest((a) => fs.appendFileSync(path.join(a, 'src/app/api/products/route.ts'), '\n// A server-side change.\n'));
  const browsers = ['--playwright-config', 'playwright.browsers.config.ts'];
  results.browserTotals = pullRequest((a) => fs.writeFileSync(path.join(a, totals), before.replace('subtotal >= 100', 'subtotal >= 120')), browsers);
  results.userAgent = pullRequest(
    (a) => fs.writeFileSync(path.join(a, totals), `${before}\nexport const isSafari = () => /Safari/.test(navigator.userAgent);\n`),
    browsers,
  );
  results.label = pullRequest((a) => fs.appendFileSync(path.join(a, 'README.md'), '\nA line of docs.\n'), [], { NIDDY_PR_LABELS: '["docs", "niddy: run-all"]' });
  results.buildConfig = pullRequest((a) => fs.appendFileSync(path.join(a, 'next.config.ts'), '\n// A build change.\n'));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 1. The cart total.
const expectedTotals = expectedRun(union(touching('src/lib/totals.ts'), smoke));
const byHand = Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'expected.json'), 'utf8')))
  .filter(([, e]) => e.mustTouch?.includes('src/lib/totals.ts'))
  .map(([title]) => title);
const totalsRun = expectRun('the cart total', results.totals, expectedTotals);
const totalsTitles = new Set([...actualRun(results.totals)].map((id) => titleOf.get(id).split(' › ').at(-1)));
for (const title of byHand) if (!totalsTitles.has(title)) problems.push(`the cart total: missed "${title}", which touches it by hand`);
if (!results.totals.files.some((f) => f.file === 'tests/cart.spec.ts')) problems.push('the cart total: cart.spec.ts should run whole for its hooks');
if (!results.totals.tests.some((t) => setup.has(t.id))) problems.push('the cart total: the setup project should run');
lines.push(`Changing the cart total runs ${totalsRun} of ${results.totals.total} tests: the ones the records link to it (all ${byHand.length} listed by hand among them), the @smoke test, cart.spec.ts whole for its hooks, and the setup project.`);

// 2. Docs only.
const readmeRun = expectRun('a README edit', results.readme, expectedRun(smoke));
if (JSON.stringify(results.readme.ignored) !== JSON.stringify([{ file: 'README.md', reason: 'docs' }])) problems.push(`a README edit: ignored ${JSON.stringify(results.readme.ignored)}`);
lines.push(`Changing only the README runs ${readmeRun} tests: the @smoke test and the setup project.`);

// 3. A new file, linked through its importer.
expectRun('a new file', results.newFile, expectedTotals);
if (!results.newFile.tests.some((t) => t.reasons.some((r) => r.includes('imports src/lib/free-shipping.ts (added)')))) problems.push('a new file: no test was linked to it');
lines.push('Adding src/lib/free-shipping.ts, imported by totals.ts, runs the same tests, linked through totals.ts.');

// 4. Test helpers.
const helperFiles = results.helpers.files.map((f) => f.file).sort();
if (results.helpers.runAll.length) problems.push(`a helper edit: ran everything: ${results.helpers.runAll.map((r) => r.reason).join('; ')}`);
for (const f of helperUsers) if (!helperFiles.includes(f)) problems.push(`a helper edit: didn't run ${f}, which imports it`);
lines.push(`Changing tests/helpers.ts runs the ${helperUsers.length} test files that import it, whole.`);

// 5. A serial group.
const group = serialGroups.find((g) => g.file === 'tests/returns.spec.ts');
const groupIds = ids((r) => r.test.file === group.file && r.test.titlePath[0] === group.title);
const serialTouch = touching('src/lib/returns.ts');
if ([...groupIds].every((id) => serialTouch.has(id))) problems.push('a serial group: src/lib/returns.ts no longer touches only part of the group, so it proves nothing');
expectRun('a serial group', results.serial, expectedRun(union(serialTouch, smoke)));
const pulledIn = results.serial.tests.filter((t) => t.reasons.some((r) => r.startsWith('in the same serial group as')));
if (pulledIn.length === 0) problems.push('a serial group: no test was pulled in by its group');
lines.push(`Changing src/lib/returns.ts, touched by part of the serial group "${group.title}", runs the whole group (${pulledIn.length} pulled in).`);

// 6. A beforeAll file.
const catalogIds = ids((r) => r.test.file === 'tests/catalog.spec.ts');
const sizeTouch = touching('src/components/size-guide-button.tsx');
if ([...catalogIds].every((id) => sizeTouch.has(id))) problems.push('a beforeAll file: size-guide-button.tsx no longer touches only part of catalog.spec.ts, so it proves nothing');
expectRun('a beforeAll file', results.beforeAll, expectedRun(union(sizeTouch, smoke)));
const catalog = results.beforeAll.files.find((f) => f.file === 'tests/catalog.spec.ts');
if (!catalog?.reasons.some((r) => r.includes('beforeAll'))) problems.push('a beforeAll file: catalog.spec.ts should run whole, for its beforeAll hook');
lines.push(`Changing src/components/size-guide-button.tsx, touched by one test in catalog.spec.ts, runs the whole file for its beforeAll hook.`);

// 7. Server code.
if (JSON.stringify(results.route.runAll.map((r) => r.rule)) !== '["server-code"]') problems.push(`an API route: should run everything by server-code, but gave ${JSON.stringify(results.route.runAll)}`);
lines.push('Changing an API route runs everything, by the server-code rule.');

// 8. The build.
const mapBuild = results.buildConfig.runAll.find((r) => r.rule === 'map-build');
if (!mapBuild?.reason.includes('next.config.ts changed')) problems.push(`next.config.ts: should run everything, naming the build input, but gave ${JSON.stringify(results.buildConfig.runAll)}`);
lines.push(`Changing next.config.ts runs everything: ${mapBuild?.reason}.`);

// 9 and 10. Browsers niddy can't record. A test runs in a browser if it's selected there, or its
// file runs whole (in every project).
const key = (file, titlePath) => `${file} › ${titlePath.join(' › ')}`;
const chromiumTests = records.filter((r) => r.test.project === 'chromium');
const inBrowser = (s, browser) =>
  new Set([
    ...s.tests.filter((t) => t.project === browser).map((t) => key(t.file, t.titlePath)),
    ...chromiumTests.filter((r) => s.files.some((f) => f.file === r.test.file)).map((r) => key(r.test.file, r.test.titlePath)),
  ]);
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

if (results.browserTotals.runAll.length) problems.push(`the cart total, with browsers: ran everything: ${JSON.stringify(results.browserTotals.runAll)}`);
const chromiumKept = new Set([...actualRun(results.browserTotals)].filter((id) => titleOf.has(id)));
if (!sameSet(chromiumKept, actualRun(results.totals))) problems.push('the cart total, with browsers: the Chromium selection changed');
const expectedEverywhere = new Set(chromiumTests.filter((r) => expectedTotals.has(r.test.id)).map((r) => key(r.test.file, r.test.titlePath)));
for (const browser of ['firefox', 'webkit']) {
  const got = inBrowser(results.browserTotals, browser);
  if (!sameSet(got, expectedEverywhere)) {
    problems.push(`the cart total, with browsers: ${browser} runs ${[...got].sort().join('; ')}, not ${[...expectedEverywhere].sort().join('; ')}`);
  }
}
lines.push(`With Firefox and WebKit projects, the cart total change also runs its ${expectedEverywhere.size} chromium tests in each of them.`);

if (results.userAgent.runAll.length) problems.push(`a user-agent check: ran everything: ${JSON.stringify(results.userAgent.runAll)}`);
const everyTest = new Set(chromiumTests.map((r) => key(r.test.file, r.test.titlePath)));
for (const browser of ['firefox', 'webkit']) {
  if (!sameSet(inBrowser(results.userAgent, browser), everyTest)) problems.push(`a user-agent check: should run all ${everyTest.size} tests in ${browser}`);
  const branch = results.userAgent.tests.find((t) => t.project === browser && t.reasons.some((r) => r.includes('src/lib/totals.ts (modified) branches on the browser: it reads navigator.userAgent')));
  if (!branch) problems.push(`a user-agent check: no ${browser} test names the check`);
}
const uaChromium = [...actualRun(results.userAgent)].filter((id) => titleOf.has(id)).length;
lines.push(`Adding a user-agent check to totals.ts runs all ${everyTest.size} tests in Firefox and in WebKit, and ${uaChromium} in Chromium, as for any change to it.`);

// 11. Asked for by hand.
if (JSON.stringify(results.label.runAll) !== JSON.stringify([{ rule: 'override', reason: 'The pull request has the "niddy: run-all" label' }])) {
  problems.push(`the run-all label: should run everything by override, but gave ${JSON.stringify(results.label.runAll)}`);
}
lines.push('Editing only the README on a pull request labelled niddy: run-all runs everything, by override.');

if (problems.length) {
  console.error(`niddy select is wrong on the storefront:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(lines.join('\n'));
