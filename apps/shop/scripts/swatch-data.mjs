// Writes the site's swatch data (apps/site/src/swatch/data.ts) from the storefront's real map:
// one stitch per test of its last run, and for each pretend change below, the tests
// `niddy select` picked, with an explanation built from niddy's own reasons.
//
// With --check it writes nothing and fails if the file is out of date, so the numbers on the
// site stay true: the storefront suite runs it after its other checks.
//
//   node scripts/swatch-data.mjs [--check]

import fs from 'node:fs';
import path from 'node:path';
import { readRecords, top, withPullRequests } from './pull-requests.mjs';

const out = path.join(top, 'apps', 'site', 'src', 'swatch', 'data.ts');

/** The changes the swatch offers, in order, and how each pretend pull request makes them. */
const CHANGES = [
  { file: 'src/lib/totals.ts', edit: (app) => fs.appendFileSync(path.join(app, 'src/lib/totals.ts'), '\n// A change.\n') },
  { file: 'src/lib/local-list.ts', edit: (app) => fs.appendFileSync(path.join(app, 'src/lib/local-list.ts'), '\n// A change.\n') },
  {
    file: 'src/components/size-guide-button.tsx',
    edit: (app) => fs.appendFileSync(path.join(app, 'src/components/size-guide-button.tsx'), '\n// A change.\n'),
  },
  { file: 'package-lock.json', edit: (app) => fs.appendFileSync(path.join(app, '..', '..', 'package-lock.json'), '\n') },
  { file: 'README.md', edit: (app) => fs.appendFileSync(path.join(app, 'README.md'), '\nA line of docs.\n') },
];

// One stitch per test, grouped by spec file: the first attempt of each.
const records = readRecords();
const tests = [...new Map(records.map((r) => [r.test.id, r])).values()];
const files = [...new Set(tests.map((r) => r.test.file))].sort();
const specs = files.map((file) => ({
  file,
  tests: tests
    .filter((r) => r.test.file === file)
    .sort((a, b) => a.test.titlePath.join(' › ').localeCompare(b.test.titlePath.join(' › ')))
    .map((r) => r.test),
}));
const index = new Map(specs.flatMap((s) => s.tests).map((t, i) => [t.id, i]));
const total = index.size;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const name = (file) => file.replace(/^tests\//, '');

/** The swatch's view of one selection: which stitches, and why, in niddy's terms. */
function describe(change, s) {
  if (s.runAll.length) {
    const rules = s.runAll.map((r) => r.rule);
    // A lockfile change trips both the dependencies rule and the map's lockfile check.
    if (!rules.every((r) => r === 'dependencies' || r === 'map-lockfile')) throw new Error(`${change.file}: the swatch can't explain ${JSON.stringify(s.runAll)} yet.`);
    return { selected: 'all', explanation: 'Dependencies changed, and coverage can’t see what that affects. Everything runs.' };
  }
  const selected = new Set(s.tests.map((t) => t.id));
  for (const f of s.files) for (const t of tests) if (t.test.file === f.file) selected.add(t.test.id);

  const touched = tests.filter((r) => r.touched.includes(change.file)).length;
  const why = (pattern) => s.tests.filter((t) => t.reasons.some((r) => pattern.test(r)));
  const smoke = why(/^tagged @smoke/);
  const setup = why(/project depends on the setup project$/);
  const explained = new Set([...smoke, ...setup, ...why(new RegExp(`^touched ${change.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `))].map((t) => t.id));
  const unexplained = s.tests.filter((t) => !explained.has(t.id) && !s.files.some((f) => f.file === t.file));
  if (unexplained.length) throw new Error(`${change.file}: the swatch can't explain why these run: ${JSON.stringify(unexplained)}`);

  const sentences = [];
  if (s.ignored.some((i) => i.file === change.file)) sentences.push('Docs can’t change how the app behaves, so the map adds nothing for it.');
  if (touched) sentences.push(`${plural(touched, 'test')} ran this file.`);
  // Whole files, grouped by why: "a.spec.ts and b.spec.ts run whole, because each has a beforeAll hook."
  const wholeBy = new Map();
  for (const f of s.files) {
    const because = f.reasons.map((r) => /, and it (.+)$/.exec(r)?.[1]).filter(Boolean)[0];
    if (!because) throw new Error(`${change.file}: the swatch can't explain why ${f.file} runs whole: ${f.reasons.join('; ')}`);
    wholeBy.set(because, [...(wholeBy.get(because) ?? []), name(f.file)]);
  }
  for (const [because, names] of wholeBy) {
    sentences.push(names.length === 1 ? `${names[0]} runs whole, because it ${because}.` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} run whole, because each ${because}.`);
  }
  if (smoke.length) sentences.push(smoke.length === 1 ? 'The @smoke test always runs.' : `The ${smoke.length} @smoke tests always run.`);
  if (setup.length) sentences.push('The setup project runs too, because these tests depend on it.');
  return { selected: [...selected].map((id) => index.get(id)).sort((a, b) => a - b), explanation: sentences.join(' ') };
}

const answers = withPullRequests(({ pullRequest }) => CHANGES.map((change) => ({ file: change.file, ...describe(change, pullRequest(change.edit)) })));

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const text = `// Generated by apps/shop/scripts/swatch-data.mjs from the storefront's last recorded run, and
// \`niddy select\` on a pretend pull request for each change. Don't edit it by hand: run
// \`npm run swatch -w apps/shop\` after the storefront suite. Its --check keeps the numbers true.

export const SUITE = 'the storefront';

/** Each spec file, and its tests' titles, in stitch order. */
export const SPECS: { file: string; tests: string[] }[] = [
${specs.map((s) => `  { file: ${q(name(s.file))}, tests: [${s.tests.map((t) => q(t.titlePath.join(' › '))).join(', ')}] },`).join('\n')}
];

export const TOTAL = ${total};

export type Change = {
  file: string;
  /** Stitch indexes niddy selected, or 'all' when it runs everything. */
  selected: number[] | 'all';
  explanation: string;
};

export const CHANGES: Change[] = [
${answers
  .map((a) => `  {\n    file: ${q(a.file)},\n    selected: ${a.selected === 'all' ? "'all'" : `[${a.selected.join(', ')}]`},\n    explanation: ${q(a.explanation)},\n  },`)
  .join('\n')}
];
`;

if (process.argv.includes('--check')) {
  if (fs.readFileSync(out, 'utf8') !== text) {
    console.error(`${path.relative(process.cwd(), out)} no longer matches the storefront's map. Run: npm run swatch -w apps/shop`);
    process.exit(1);
  }
  console.log(`The site's swatch matches the storefront's map: ${total} tests, ${answers.length} changes.`);
} else {
  fs.writeFileSync(out, text);
  console.log(`Wrote ${path.relative(process.cwd(), out)}: ${total} tests in ${specs.length} spec files, ${answers.length} changes.`);
  for (const a of answers) console.log(`  ${a.file}: ${a.selected === 'all' ? 'everything' : a.selected.length}. ${a.explanation}`);
}
