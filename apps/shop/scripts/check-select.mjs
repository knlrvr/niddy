// Checks `niddy select` on the storefront with two pull requests:
//   - one that changes the cart total (src/lib/totals.ts) must select exactly the tests whose
//     records touched that file, every test tests/expected.json says by hand must touch it, and
//     the @smoke tests, which always run;
//   - one that only edits the README must select the @smoke tests and nothing else;
//   - one that edits an API route must run everything, naming the server-code rule;
//   - one that moves the free-shipping threshold into a new file, which totals.ts imports, must
//     select the same tests as the first: the new file links through its importer;
//   - one that edits the shared test helpers (tests/helpers.ts) must run every test file that
//     imports them, and only those.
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
const changed = 'src/lib/totals.ts';
const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const project = path.relative(top, root);

// What the run's own records say touched the file, read directly rather than through niddy.
const runDir = path.join(root, '.niddy', 'runs', 'snapshot');
const records = fs
  .readdirSync(runDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
const smoke = [...new Set(records.filter((r) => r.test.tags?.includes('@smoke')).map((r) => r.test.id))].sort();
const fromRecords = [...new Set(records.filter((r) => r.touched.includes(changed) || r.incomplete).map((r) => r.test.id).concat(smoke))].sort();
const titleOf = new Map(records.map((r) => [r.test.id, r.test.title]));
const expected = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'expected.json'), 'utf8'));
const byHand = Object.entries(expected)
  .filter(([, e]) => e.mustTouch?.includes(changed))
  .map(([title]) => title);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-shop-select-'));
let selection;
let docsOnly;
let apiRoute;
let newFile;
const added = 'src/lib/free-shipping.ts';
let helperChange;
const helpers = 'tests/helpers.ts';
// The test files that import the helpers, found by reading them rather than through niddy's scan.
const helperUsers = fs
  .readdirSync(path.join(root, 'tests'))
  .filter((f) => /\.ts$/.test(f) && /from '\.\/helpers'/.test(fs.readFileSync(path.join(root, 'tests', f), 'utf8')))
  .map((f) => `tests/${f}`)
  .sort();
const route = 'src/app/api/products/route.ts';
try {
  const clone = path.join(tmp, 'repo');
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
  execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
  const app = path.join(clone, project);
  execFileSync(process.execPath, [niddy, 'record', '--commit', head, '--out', path.join(app, '.niddy', 'maps', `${head}.json.gz`)], { cwd: root });

  // The pull request: free shipping from $120 instead of $100.
  const file = path.join(app, changed);
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes('subtotal >= 100')) throw new Error(`${changed} no longer has the line this check edits.`);
  fs.writeFileSync(file, before.replace('subtotal >= 100', 'subtotal >= 120'));

  const select = () => JSON.parse(execFileSync(process.execPath, [niddy, 'select', '--base', head, '--json'], { cwd: app, encoding: 'utf8' }));
  selection = select();

  // The second pull request only touches the README.
  fs.writeFileSync(file, before);
  fs.appendFileSync(path.join(app, 'README.md'), '\nA line of docs.\n');
  docsOnly = select();

  // The third only touches an API route, which runs on the server.
  execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
  fs.appendFileSync(path.join(app, route), '\n// A server-side change.\n');
  apiRoute = select();

  // The fourth adds a file and imports it from the cart total.
  execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
  fs.writeFileSync(path.join(app, added), 'export const FREE_SHIPPING_FROM = 100;\n');
  fs.writeFileSync(
    file,
    `import { FREE_SHIPPING_FROM } from './free-shipping';\n${before.replace('subtotal >= 100', 'subtotal >= FREE_SHIPPING_FROM')}`,
  );
  newFile = select();

  // The fifth only edits the shared test helpers.
  execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
  fs.rmSync(path.join(app, added));
  fs.appendFileSync(path.join(app, helpers), '\n// A helper change.\n');
  helperChange = select();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const selected = selection.tests.map((t) => t.id).sort();
const problems = [];
if (selection.runAll.length) problems.push(`it ran everything: ${selection.runAll.map((r) => r.reason).join('; ')}`);
if (selection.files.length) problems.push(`it ran whole files: ${selection.files.map((f) => f.file).join(', ')}`);
if (JSON.stringify(selection.changes.map((c) => c.path)) !== JSON.stringify([changed])) problems.push(`it saw these changes: ${selection.changes.map((c) => c.path).join(', ')}`);
const extra = selected.filter((id) => !fromRecords.includes(id));
const missing = fromRecords.filter((id) => !selected.includes(id));
if (extra.length) problems.push(`it selected tests the records don't link to ${changed}: ${extra.map((id) => titleOf.get(id)).join('; ')}`);
if (missing.length) problems.push(`it missed tests the records link to ${changed}: ${missing.map((id) => titleOf.get(id)).join('; ')}`);
const selectedTitles = new Set(selection.tests.map((t) => t.titlePath.at(-1)));
const missedByHand = byHand.filter((title) => !selectedTitles.has(title));
if (missedByHand.length) problems.push(`it missed tests that touch ${changed} by hand: ${missedByHand.join('; ')}`);

if (smoke.length === 0) problems.push('no record has the @smoke tag');

const docsSelected = docsOnly.tests.map((t) => t.id).sort();
if (docsOnly.runAll.length || docsOnly.files.length || JSON.stringify(docsSelected) !== JSON.stringify(smoke)) {
  problems.push(`a README-only change should select just the @smoke tests, but selected ${docsSelected.length} tests${docsOnly.runAll.length ? ` and ran everything: ${docsOnly.runAll.map((r) => r.reason).join('; ')}` : ''}`);
}
if (JSON.stringify(docsOnly.ignored) !== JSON.stringify([{ file: 'README.md', reason: 'docs' }])) problems.push(`a README-only change ignored ${JSON.stringify(docsOnly.ignored)}`);

const routeRules = apiRoute.runAll.map((r) => r.rule);
if (JSON.stringify(routeRules) !== '["server-code"]') problems.push(`an API route change should run everything by the server-code rule, but gave ${JSON.stringify(apiRoute.runAll)}`);

const newSelected = newFile.tests.map((t) => t.id).sort();
if (newFile.runAll.length) problems.push(`a new file imported by ${changed} ran everything: ${newFile.runAll.map((r) => r.reason).join('; ')}`);
if (JSON.stringify(newSelected) !== JSON.stringify(selected)) problems.push(`a new file imported by ${changed} selected ${newSelected.length} tests, not the ${selected.length} a change to ${changed} selects`);
const linked = newFile.tests.filter((t) => t.reasons.some((r) => r.includes(`imports ${added} (added)`))).length;
if (linked === 0) problems.push(`no test was linked to ${added} through ${changed}`);

const helperFiles = helperChange.files.map((f) => f.file).sort();
if (helperChange.runAll.length) problems.push(`a helper change ran everything: ${helperChange.runAll.map((r) => r.reason).join('; ')}`);
if (helperUsers.length === 0 || JSON.stringify(helperFiles) !== JSON.stringify(helperUsers)) {
  problems.push(`a helper change ran ${helperFiles.join(', ') || 'no files'}, not the files that import it: ${helperUsers.join(', ')}`);
}

if (problems.length || selected.length === 0) {
  console.error(`niddy select on a change to ${changed} is wrong: ${problems.join('. ') || 'it selected nothing'}.`);
  process.exit(1);
}
console.log(
  `Changing the cart total (${changed}) selects ${selected.length} of ${selection.total} tests: exactly the ones the records link to it, including all ${byHand.length} listed by hand, plus ${smoke.length} @smoke test(s).`,
);
console.log(`Changing only the README selects the ${smoke.length} @smoke test(s) and nothing else.`);
console.log(`Adding ${added}, imported by ${changed}, links through it: the same ${newSelected.length} tests, ${linked} of them for the new file.`);
console.log(`Changing ${helpers} runs the ${helperFiles.length} test files that import it, and no others.`);
console.log(`Changing an API route (${route}) runs everything: ${apiRoute.runAll[0].reason} [server-code].`);
