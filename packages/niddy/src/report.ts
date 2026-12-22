// The pull request report, in Markdown: what niddy runs and why, what it skips, the time that
// saves, and the audit's running result. `niddy select --report <file>` writes it, for a pull
// request comment or a CI job summary.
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

export type FlakyTest = { id: string; file: string; titlePath: string[]; project: string; mainRuns: number; failingRuns: number };

export type ReportInput = {
  selection: Selection;
  /** The map's tests, for the skipped list; null without a map. */
  map: CoverageMap | null;
  plan: RunPlan;
  time: { avoidedMs: number; totalMs: number } | null;
  wall: { runs: number; ratio: number | null };
  counts: MissCounts;
  stats: AuditStats;
  /** Tests in the selection that are known to be flaky on main. */
  flaky: FlakyTest[];
};

/** Text that can't break a table cell or a line: pipes escaped, line breaks flattened. */
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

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

export function pullRequestReport(r: ReportInput): string {
  const { selection: s } = r;
  const out: string[] = [];
  const runAll = s.runAll.length > 0;
  const wholeFiles = s.files.length ? `, plus ${plural(s.files.length, 'whole test file')}` : '';

  out.push(runAll ? `## niddy: ${s.total ? `all ${s.total} tests run` : 'every test runs'}` : `## niddy: ${s.tests.length} of ${s.total} tests selected${wholeFiles}`, '');
  if (!runAll) out.push(`${text(r.plan.reason)}.`, '');

  // The summary table: what ran, time, the audit.
  const rows: [string, string][] = [];
  if (!runAll && r.map) {
    const selected = selectedBy(s);
    const skipped = Object.entries(r.map.tests).filter(([id, t]) => !selected({ id, ...t })).length;
    rows.push(['Skipped', plural(skipped, 'test')]);
  }
  if (r.time && !runAll) {
    const lead = r.plan.runs === 'everything' && !runAll ? 'selective mode would avoid' : 'avoided';
    rows.push(['Test time', `${formatDuration(r.time.avoidedMs)} of ${formatDuration(r.time.totalMs)} ${lead}`]);
    rows.push([
      'Wall-clock',
      r.wall.ratio === null
        ? `not estimated until the audit has ${MIN_TIMED_RUNS} timed full runs (it has ${r.wall.runs})`
        : `about ${formatDuration(r.time.avoidedMs * r.wall.ratio)}, from ${plural(r.wall.runs, 'timed full run')}`,
    ]);
  }
  const { counts, stats } = r;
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
  out.push('| | |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${v} |`), '');

  if (runAll) {
    out.push('### Why everything runs', '', ...s.runAll.map((x) => `- ${text(x.reason)} (${code(x.rule, false)})`), '');
    return out.join('\n');
  }

  out.push('### Known flaky in this selection', '');
  if (r.flaky.length) out.push(...r.flaky.map((t) => `- ${testName(t, false)}: didn't pass cleanly in ${t.failingRuns} of ${plural(t.mainRuns, 'main run')}`));
  else out.push('None known: no selected test has passed on retry or failed only sometimes in the audit\'s main runs.');
  out.push('');

  out.push(`### Selected (${s.tests.length}${s.files.length ? ` tests, ${plural(s.files.length, 'whole file')}` : ''})`, '');
  if (s.tests.length || s.files.length) {
    out.push('| Test | Why |', '|---|---|');
    for (const f of s.files) out.push(`| ${code(f.file)} (whole file) | ${f.reasons.map(text).join('; ')} |`);
    for (const t of s.tests) out.push(`| ${testName(t)} | ${t.reasons.map(text).join('; ')} |`);
  } else {
    out.push('Nothing: no changed file reaches a test.');
  }
  out.push('');

  if (r.map) {
    const selected = selectedBy(s);
    const skipped = Object.entries(r.map.tests)
      .filter(([id, t]) => !selected({ id, ...t }))
      .map(([, t]) => t)
      .sort((a, b) => `${a.file} ${a.titlePath.join(' ')} ${a.project}`.localeCompare(`${b.file} ${b.titlePath.join(' ')} ${b.project}`));
    out.push(`### Skipped (${skipped.length})`, '');
    if (skipped.length) out.push('<details><summary>The tests no changed file reaches</summary>', '', ...skipped.map((t) => `- ${testName(t, false)}`), '', '</details>');
    else out.push('None.');
    out.push('');
  }
  return out.join('\n');
}
