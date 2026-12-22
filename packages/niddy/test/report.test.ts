// Snapshot tests for the pull request report's Markdown. The snapshots are in test/snapshots/;
// after a deliberate change to the report, rewrite them with UPDATE_SNAPSHOTS=1 and read the diff.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LedgerEntry } from '../src/audit.ts';
import { knownFlaky } from '../src/classify.ts';
import { auditStats } from '../src/confidence.ts';
import type { CoverageMap } from '../src/coverage-map.ts';
import { htmlReport, pullRequestReport, type ReportInput } from '../src/report.ts';
import { runPlan } from '../src/sampling.ts';
import type { Selection } from '../src/select.ts';

function matchesSnapshot(name: string, actual: string, extension = 'md') {
  const file = fileURLToPath(new URL(`./snapshots/${name}.${extension}`, import.meta.url));
  if (process.env.UPDATE_SNAPSHOTS) {
    fs.mkdirSync(new URL('./snapshots/', import.meta.url), { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.ok(fs.existsSync(file), `No snapshot at ${file}. Run the tests with UPDATE_SNAPSHOTS=1 to write it, then read it.`);
  assert.equal(actual, fs.readFileSync(file, 'utf8'));
}

const mapTest = (file: string, title: string, durationMs: number, project = 'chromium') => ({
  file,
  titlePath: [title],
  project,
  tags: [],
  touched: [],
  incomplete: false,
  status: 'passed',
  durationMs,
  attempts: 1,
});

const map = {
  schema: 3,
  meta: {},
  tests: {
    cart: mapTest('tests/cart.spec.ts', 'adds a reel', 1200),
    total: mapTest('tests/cart.spec.ts', 'shows the total', 900),
    pipe: mapTest('tests/search.spec.ts', 'finds `rods` | reels', 700),
    login: mapTest('tests/auth.setup.ts', 'sign in', 400, 'setup'),
    faq: mapTest('tests/faq.spec.ts', 'opens an answer', 600),
    home: mapTest('tests/home.spec.ts', 'shows the headline @smoke', 300),
    // A title with a pipe and backticks, which must not break the Markdown.
    odd: mapTest('tests/odd `name`.spec.ts', 'price | with\ntax', 100),
  },
  files: {},
} as unknown as CoverageMap;

const selection: Selection = {
  runAll: [],
  tests: [
    { id: 'login', file: 'tests/auth.setup.ts', titlePath: ['sign in'], project: 'setup', reasons: ['a setup project the selected tests depend on'] },
    { id: 'cart', file: 'tests/cart.spec.ts', titlePath: ['adds a reel'], project: 'chromium', reasons: ['touched src/lib/money.ts (modified)', 'touched src/cart.ts (modified)'] },
    { id: 'home', file: 'tests/home.spec.ts', titlePath: ['shows the headline @smoke'], project: 'chromium', reasons: ['tagged @smoke, which always runs'] },
  ],
  files: [{ file: 'tests/search.spec.ts', reasons: ['the test file changed'] }],
  ignored: [],
  total: 7,
};

/** A ledger: main runs where `cart` sometimes fails, a pull request audit with a miss, and a fallback. */
function ledger(): LedgerEntry[] {
  const line = (pullRequest: number | null, results: Record<string, string>, runAll: string[] = [], misses = 0) =>
    ({
      pullRequest,
      results,
      selection: { runAll: runAll.map((rule) => ({ rule, reason: rule })), tests: [], files: [], total: 6 },
      misses: Array.from({ length: misses }, () => ({ id: 'faq', file: 'tests/faq.spec.ts', titlePath: ['opens an answer'], project: 'chromium', attempts: ['failed'] })),
    }) as unknown as LedgerEntry;
  return [
    line(null, { cart: 'passed', home: 'passed' }),
    line(null, { cart: 'failed', home: 'passed' }),
    line(null, { cart: 'passed', home: 'passed' }),
    line(12, { cart: 'passed', faq: 'failed' }, [], 1),
    line(null, { cart: 'flaky', home: 'passed' }, ['dependencies']),
  ];
}

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  const entries = ledger();
  const flaky = selection.tests.flatMap((t) => {
    const f = knownFlaky(entries, t.id);
    return f ? [{ ...t, ...f }] : [];
  });
  return {
    selection,
    map,
    plan: runPlan('selective', 3, 0.1),
    time: { avoidedMs: 1500, totalMs: 4100 },
    wall: { runs: 12, ratio: 0.27 },
    counts: { audits: 5, raw: 1, 'likely flaky': 0, 'likely regression': 1, unclear: 0 },
    stats: auditStats(entries),
    flaky,
    ...overrides,
  };
}

describe('pullRequestReport', () => {
  test('a selective run: selected tests with reasons, skipped ones, time, the audit and a known-flaky test', () => {
    matchesSnapshot('report-selective', pullRequestReport(input()));
  });

  test('shadow mode on a new repo: no audits, no wall-clock estimate, nothing known to be flaky', () => {
    const empty = auditStats([]);
    matchesSnapshot(
      'report-shadow',
      pullRequestReport(input({ plan: runPlan('shadow', null, 0.1), wall: { runs: 0, ratio: null }, counts: { audits: 0, raw: 0, 'likely flaky': 0, 'likely regression': 0, unclear: 0 }, stats: empty, flaky: [] })),
    );
  });

  test('everything runs: the reasons, and no lists', () => {
    const runAll: Selection = { ...selection, runAll: [{ rule: 'dependencies', reason: 'package-lock.json changed' }, { rule: 'override', reason: 'The pull request has the "niddy: run-all" label' }], tests: [], files: [] };
    matchesSnapshot('report-run-all', pullRequestReport(input({ selection: runAll, time: { avoidedMs: 0, totalMs: 4100 } })));
  });

  test('without a map: every test runs, with nothing to count', () => {
    const noMap: Selection = { runAll: [{ rule: 'no-map', reason: 'No readable map in .niddy/maps.' }], tests: [], files: [], ignored: [], total: 0 };
    matchesSnapshot('report-no-map', pullRequestReport(input({ selection: noMap, map: null, time: null })));
  });

  test('a title mentions no one, references no issue, and links, embeds or marks up nothing', () => {
    const hostile: Selection = {
      ...selection,
      files: [],
      tests: [
        {
          id: 'x',
          file: 'tests/x.spec.ts',
          titlePath: ["shows @admin's badge, fixes #12", '![pixel](https://example.com/p.png) [docs](https://example.com) <img src=x> *bold* _it_ ~gone~'],
          project: '@team',
          reasons: ['tagged @smoke, which always runs'],
        },
      ],
    };
    const report = pullRequestReport(input({ selection: hostile, map: null }));
    const row = report.split('\n').find((l) => l.includes('tests/x.spec.ts'))!;
    assert.equal(
      row,
      "| `tests/x.spec.ts` › shows @&#8203;admin's badge, fixes #&#8203;12 › !\\[pixel\\](https://example.com/p.png) \\[docs\\](https://example.com) \\<img src=x\\> \\*bold\\* \\_it\\_ \\~gone\\~ [@&#8203;team] | tagged @&#8203;smoke, which always runs |",
    );
    // Outside a code span, no @name or #number is left for GitHub to link.
    assert.doesNotMatch(report.replace(/`[^`]*`/g, ''), /(?<!&)[@#][\w-]/);
  });
});

/** Each opened element is closed, in order: void elements aside. */
function balanced(page: string): string[] {
  const stack: string[] = [];
  const problems: string[] = [];
  for (const [, close, name] of page.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
    if (['meta', 'br', 'html'].includes(name) && !close) continue;
    if (name === 'html') continue;
    if (!close) stack.push(name);
    else if (stack.pop() !== name) problems.push(`</${name}> closes the wrong element`);
  }
  return [...problems, ...stack.map((n) => `<${n}> is never closed`)];
}

describe('htmlReport', () => {
  test('renders the same content as one HTML page', () => {
    matchesSnapshot('report-selective', htmlReport(input()), 'html');
    const runAll: Selection = { ...selection, runAll: [{ rule: 'dependencies', reason: 'package-lock.json changed' }], tests: [], files: [] };
    matchesSnapshot('report-run-all', htmlReport(input({ selection: runAll })), 'html');
  });

  test('needs nothing from outside the file: no scripts, links, images, fonts or imports', () => {
    const page = htmlReport(input());
    for (const outside of [/<script/i, /<link/i, /<img/i, /<iframe/i, /\ssrc=/i, /\shref=/i, /@import/i, /url\(/i, /https?:\/\//i]) {
      assert.doesNotMatch(page, outside);
    }
    assert.deepEqual(balanced(page), []);
    assert.deepEqual(balanced(htmlReport(input({ selection: { ...selection, runAll: [{ rule: 'config', reason: 'x' }] } }))), []);
  });

  test('a title or path with markup in it is shown as text, never run', () => {
    const hostile: Selection = {
      ...selection,
      files: [],
      tests: [{ id: 'x', file: 'tests/<b>.spec.ts', titlePath: ['<script>alert("hi")</script> & more'], project: "it's", reasons: ['touched <img onerror=x>'] }],
    };
    const page = htmlReport(input({ selection: hostile, map: null }));
    assert.match(page, /<code>tests\/&lt;b&gt;\.spec\.ts<\/code> › &lt;script&gt;alert\(&quot;hi&quot;\)&lt;\/script&gt; &amp; more <span class="project">\[it&#39;s\]<\/span>/);
    assert.match(page, /touched &lt;img onerror=x&gt;/);
    assert.doesNotMatch(page, /<script|<img/);
    assert.deepEqual(balanced(page), []);
  });
});

describe('knownFlaky', () => {
  test('a pass on retry, or both failing and passing on main, is known flaky; steady or always failing is not', () => {
    const entries = ledger();
    assert.deepEqual(knownFlaky(entries, 'cart'), { mainRuns: 4, failingRuns: 2 });
    assert.equal(knownFlaky(entries, 'home'), null);
    // faq only failed, and only in a pull request audit.
    assert.equal(knownFlaky(entries, 'faq'), null);
  });
});

describe('known flaky from flake repro', () => {
  test('a test repro saw flake is marked with its repro counts and its most likely explanation', () => {
    const t = selection.tests[0];
    const flaky = [{ ...t, mainRuns: 0, failingRuns: 0, repro: { passed: 12, failed: 10 }, explanation: 'click button "Pay <now>" before response GET /api/session (strong)' }];
    const md = pullRequestReport(input({ flaky }));
    assert.ok(md.includes('failed in 10 of 22 runs of niddy flake repro; most likely explanation: click button'), md);
    assert.doesNotMatch(md, /didn't pass cleanly in 0/);
    const page = htmlReport(input({ flaky }));
    assert.ok(page.includes('&lt;now&gt;') && !page.includes('"Pay <now>"'));
  });
});
