// The pull request report: what niddy runs and why, what it skips, the time that saves, and the
// audit's running result. `niddy select --report <file>` writes it: Markdown for a pull request
// comment or a CI job summary, or, for a file ending in .html, one self-contained HTML page that
// works offline. Both render the same model.
//
// Every number comes with what it's out of. The audit line always gives the raw miss count; the
// labels, when there are misses, come after it.

import { selectedBy } from './audit.ts';
import type { MissCounts } from './classify.ts';
import type { AuditStats } from './confidence.ts';
import { percent } from './confidence.ts';
import type { CoverageMap } from './coverage-map.ts';
import type { RunPlan } from './sampling.ts';
import type { Selection } from './select.ts';
import { formatDuration, MIN_TIMED_RUNS } from './time-saved.ts';

export type FlakyTest = {
  id: string;
  file: string;
  titlePath: string[];
  project: string;
  mainRuns: number;
  failingRuns: number;
  /** Its runs under `niddy flake repro`, when repro saw it both pass and fail. */
  repro?: { passed: number; failed: number };
  /** Explain's most likely explanation, with its label, when one has enough evidence. */
  explanation?: string | null;
};

export type ReportInput = {
  selection: Selection;
  /** The map's tests, for the skipped list; null without a map. */
  map: CoverageMap | null;
  plan: RunPlan;
  time: { avoidedMs: number; totalMs: number } | null;
  wall: { runs: number; ratio: number | null };
  counts: MissCounts;
  stats: AuditStats;
  /** Tests in the selection known to be flaky: on main, or under `niddy flake repro`. */
  flaky: FlakyTest[];
};

/**
 * Text that shows as written: it can't break a table cell or a line, turn into a link, an image,
 * markup or emphasis, or mention anyone. A test title like "shows @admin's badge" would otherwise
 * notify the GitHub user admin, and "fixes #12" would add a reference to issue 12, from every
 * report. A zero-width space after the @ or # stops both, as Dependabot's release notes do.
 */
const text = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/[|`*_[\]<>~]/g, (c) => `\\${c}`)
    .replace(/[\r\n]+/g, ' ')
    .replace(/([@#])(?=[\w-])/g, '$1&#8203;');

/**
 * Inline code, with a fence longer than any run of backticks inside. A pipe needs escaping in a
 * table cell even inside code, but elsewhere the backslash would show.
 */
function code(s: string, inTable = true): string {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const body = s.replace(/[\r\n]+/g, ' ');
  return `${fence}${longest ? ' ' : ''}${inTable ? body.replace(/\|/g, '\\|') : body}${longest ? ' ' : ''}${fence}`;
}

const testName = (t: { file: string; titlePath: string[]; project: string }, inTable = true) =>
  `${code(t.file, inTable)} › ${text(t.titlePath.join(' › '))}${t.project ? ` [${text(t.project)}]` : ''}`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type TestRef = { file: string; titlePath: string[]; project: string };

/** The report's content, as plain text, for either format to render. */
export type ReportModel = {
  title: string;
  /** The run plan's reason, or null when everything runs. */
  plan: string | null;
  rows: [string, string][];
  /** Why everything runs, or null when the selection applies. */
  runAll: { reason: string; rule: string }[] | null;
  flaky: (TestRef & { mainRuns: number; failingRuns: number; repro?: { passed: number; failed: number }; explanation?: string | null })[];
  selected: { files: { file: string; reasons: string[] }[]; tests: (TestRef & { reasons: string[] })[] };
  /** The map's tests the selection skips, or null without a map. */
  skipped: TestRef[] | null;
};

const FLAKY_NONE = "None known: no selected test has passed on retry or failed only sometimes in the audit's main runs.";
const NOTHING_SELECTED = 'Nothing: no changed file reaches a test.';
const SKIPPED_SUMMARY = 'The tests no changed file reaches';
const byName = (a: TestRef, b: TestRef) => `${a.file} ${a.titlePath.join(' ')} ${a.project}`.localeCompare(`${b.file} ${b.titlePath.join(' ')} ${b.project}`);

export function reportModel(r: ReportInput): ReportModel {
  const { selection: s, counts, stats } = r;
  const runAll = s.runAll.length > 0;
  const wholeFiles = s.files.length ? `, plus ${plural(s.files.length, 'whole test file')}` : '';
  const selected = selectedBy(s);
  const skipped =
    !runAll && r.map
      ? Object.entries(r.map.tests)
          .filter(([id, t]) => !selected({ id, ...t }))
          .map(([, t]) => ({ file: t.file, titlePath: t.titlePath, project: t.project }))
          .sort(byName)
      : null;

  const rows: [string, string][] = [];
  if (skipped) rows.push(['Skipped', plural(skipped.length, 'test')]);
  if (r.time && !runAll) {
    const lead = r.plan.runs === 'everything' ? 'selective mode would avoid' : 'avoided';
    rows.push(['Test time', `${formatDuration(r.time.avoidedMs)} of ${formatDuration(r.time.totalMs)} ${lead}`]);
    rows.push([
      'Wall-clock',
      r.wall.ratio === null
        ? `not estimated until the audit has ${MIN_TIMED_RUNS} timed full runs (it has ${r.wall.runs})`
        : `about ${formatDuration(r.time.avoidedMs * r.wall.ratio)}, from ${plural(r.wall.runs, 'timed full run')}`,
    ]);
  }
  rows.push([
    'Audit',
    stats.selective
      ? `${plural(counts.raw, 'raw miss', 'raw misses')} across ${plural(stats.selective, 'audit')} where niddy would have skipped tests (95% upper bound on the miss rate: ${percent(stats.upperBound)})`
      : `${plural(counts.raw, 'raw miss', 'raw misses')}; no audit yet where niddy would have skipped tests, so nothing is known about the miss rate`,
  ]);
  if (counts.raw) rows.push(['Misses by label', `${counts['likely flaky']} likely flaky, ${counts['likely regression']} likely regression, ${counts.unclear} unclear`]);
  const rules = Object.entries(stats.fallbackRules)
    .map(([rule, n]) => `${rule} ${n}`)
    .join(', ');
  rows.push(['Fallback', stats.audits ? `the whole suite in ${stats.fallback} of ${plural(stats.audits, 'audit')} (${percent(stats.fallback / stats.audits)})${rules ? `: ${rules}` : ''}` : 'no audits yet']);

  return {
    title: runAll ? `niddy: ${s.total ? `all ${s.total} tests run` : 'every test runs'}` : `niddy: ${s.tests.length} of ${s.total} tests selected${wholeFiles}`,
    plan: runAll ? null : `${r.plan.reason}.`,
    rows,
    runAll: runAll ? s.runAll.map(({ reason, rule }) => ({ reason, rule })) : null,
    flaky: runAll ? [] : r.flaky,
    selected: { files: s.files, tests: s.tests },
    skipped,
  };
}

const flakyNote = (t: { mainRuns: number; failingRuns: number; repro?: { passed: number; failed: number }; explanation?: string | null }) =>
  [
    t.failingRuns ? `didn't pass cleanly in ${t.failingRuns} of ${plural(t.mainRuns, 'main run')}` : null,
    t.repro ? `failed in ${t.repro.failed} of ${plural(t.repro.failed + t.repro.passed, 'run')} of niddy flake repro` : null,
    t.explanation ? `most likely explanation: ${t.explanation}` : null,
  ]
    .filter(Boolean)
    .join('; ');
const selectedHeading = (m: ReportModel) => `Selected (${m.selected.tests.length}${m.selected.files.length ? ` tests, ${plural(m.selected.files.length, 'whole file')}` : ''})`;

/** The report in Markdown, for a pull request comment or a job summary. */
export function pullRequestReport(r: ReportInput): string {
  const m = reportModel(r);
  const out: string[] = [`## ${m.title}`, ''];
  if (m.plan) out.push(text(m.plan), '');
  out.push('| | |', '|---|---|', ...m.rows.map(([k, v]) => `| ${k} | ${v} |`), '');

  if (m.runAll) {
    out.push('### Why everything runs', '', ...m.runAll.map((x) => `- ${text(x.reason)} (${code(x.rule, false)})`), '');
    return out.join('\n');
  }

  out.push('### Known flaky in this selection', '');
  if (m.flaky.length) out.push(...m.flaky.map((t) => `- ${testName(t, false)}: ${flakyNote(t)}`));
  else out.push(FLAKY_NONE);
  out.push('');

  out.push(`### ${selectedHeading(m)}`, '');
  if (m.selected.tests.length || m.selected.files.length) {
    out.push('| Test | Why |', '|---|---|');
    for (const f of m.selected.files) out.push(`| ${code(f.file)} (whole file) | ${f.reasons.map(text).join('; ')} |`);
    for (const t of m.selected.tests) out.push(`| ${testName(t)} | ${t.reasons.map(text).join('; ')} |`);
  } else {
    out.push(NOTHING_SELECTED);
  }
  out.push('');

  if (m.skipped) {
    out.push(`### Skipped (${m.skipped.length})`, '');
    if (m.skipped.length) out.push(`<details><summary>${SKIPPED_SUMMARY}</summary>`, '', ...m.skipped.map((t) => `- ${testName(t, false)}`), '', '</details>');
    else out.push('None.');
    out.push('');
  }
  return out.join('\n');
}

/** Text safe anywhere in HTML: in elements and in quoted attributes. */
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const htmlTest = (t: TestRef) =>
  `<code>${html(t.file)}</code> › ${html(t.titlePath.join(' › '))}${t.project ? ` <span class="project">[${html(t.project)}]</span>` : ''}`;

// Everything the page needs is in the file: no scripts, fonts, images or links out, so it opens
// the same from a CI artifact, an email or a laptop with no network.
const STYLE = `
:root { color-scheme: light dark; --fg: #1d232a; --muted: #5b6672; --line: #d8dee4; --bg: #ffffff; --band: #f4f6f8; --accent: #2f6f8f; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6e9ec; --muted: #9aa5b1; --line: #2f3a45; --bg: #12171c; --band: #1a2128; --accent: #7fb8d4; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
h1 { font-size: 1.6rem; margin: 0 0 0.5rem; }
h2 { font-size: 1.15rem; margin: 2rem 0 0.75rem; }
p { margin: 0 0 1rem; }
.plan { color: var(--muted); }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; vertical-align: top; padding: 0.45rem 0.75rem; border-bottom: 1px solid var(--line); }
.summary th { width: 11rem; color: var(--muted); font-weight: 600; }
thead th { background: var(--band); }
code { font: 0.9em/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.project, .whole { color: var(--muted); }
ul { padding-left: 1.25rem; margin: 0; }
li { margin: 0.2rem 0; }
details summary { cursor: pointer; color: var(--accent); }
details ul { margin-top: 0.5rem; }
footer { margin-top: 3rem; color: var(--muted); font-size: 0.85rem; }
`;

/** The report as one self-contained HTML page that works offline. */
export function htmlReport(r: ReportInput): string {
  const m = reportModel(r);
  const out: string[] = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${html(m.title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${html(m.title)}</h1>`,
  ];
  if (m.plan) out.push(`<p class="plan">${html(m.plan)}</p>`);
  out.push('<table class="summary">', '<tbody>', ...m.rows.map(([k, v]) => `<tr><th scope="row">${html(k)}</th><td>${html(v)}</td></tr>`), '</tbody>', '</table>');

  if (m.runAll) {
    out.push('<h2>Why everything runs</h2>', '<ul>', ...m.runAll.map((x) => `<li>${html(x.reason)} (<code>${html(x.rule)}</code>)</li>`), '</ul>');
  } else {
    out.push('<h2>Known flaky in this selection</h2>');
    out.push(m.flaky.length ? ['<ul>', ...m.flaky.map((t) => `<li>${htmlTest(t)}: ${html(flakyNote(t))}</li>`), '</ul>'].join('\n') : `<p>${html(FLAKY_NONE)}</p>`);

    out.push(`<h2>${html(selectedHeading(m))}</h2>`);
    if (m.selected.tests.length || m.selected.files.length) {
      out.push('<table>', '<thead><tr><th scope="col">Test</th><th scope="col">Why</th></tr></thead>', '<tbody>');
      for (const f of m.selected.files) out.push(`<tr><td><code>${html(f.file)}</code> <span class="whole">(whole file)</span></td><td>${f.reasons.map(html).join('<br>')}</td></tr>`);
      for (const t of m.selected.tests) out.push(`<tr><td>${htmlTest(t)}</td><td>${t.reasons.map(html).join('<br>')}</td></tr>`);
      out.push('</tbody>', '</table>');
    } else {
      out.push(`<p>${html(NOTHING_SELECTED)}</p>`);
    }

    if (m.skipped) {
      out.push(`<h2>Skipped (${m.skipped.length})</h2>`);
      out.push(
        m.skipped.length
          ? [`<details><summary>${html(SKIPPED_SUMMARY)}</summary>`, '<ul>', ...m.skipped.map((t) => `<li>${htmlTest(t)}</li>`), '</ul>', '</details>'].join('\n')
          : '<p>None.</p>',
      );
    }
  }
  out.push('<footer>Written by niddy select --report.</footer>', '</main>', '</body>', '</html>', '');
  return out.join('\n');
}
