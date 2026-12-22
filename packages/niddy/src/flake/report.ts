// Explain's reports: the side-by-side HTML page for one test, its wording, and signatures to
// cluster tests by.
//
// The wording is careful on purpose. A hypothesis is the fact that best tells failing runs from
// passing ones; it isn't shown to cause anything, so reports say "most likely explanation" and
// give the evidence beside it, never "root cause".

import type { AlignedEvent, AlignedRun, Alignment } from './align.ts';
import { describe, globalNames, type Fact } from './facts.ts';
import type { Explanation } from './explain.ts';
import type { Assessed } from './stats.ts';

/** Whether a hypothesis is worth calling an explanation at all. */
export const isExplanation = (h: Assessed | undefined): boolean => !!h && h.confidence !== 'not enough evidence';

/** "Evidence: 9 of 10 failing runs, 0 of 10 passing runs." */
export const evidence = (h: Assessed) => `Evidence: ${h.failing.with} of ${h.failing.of} failing runs, ${h.passing.with} of ${h.passing.of} passing runs.`;

/** The headline for a test: its most likely explanation, or that there isn't one yet. */
export function headline(result: Explanation): string {
  const top = result.hypotheses[0];
  if (!result.failed || !result.passed) return 'Nothing to compare yet: it needs both passing and failing runs.';
  if (!top || !isExplanation(top)) return top ? `No explanation has enough evidence yet. The best candidate: ${top.lead.text}.` : 'Nothing is more common in the failing runs than in the passing ones.';
  return `Most likely explanation (${top.confidence}): ${top.lead.text}.`;
}

/**
 * What a hypothesis says, without what's particular to one test's runs (occurrence numbers, body
 * hashes, the n-th of a kind of action), so tests that fail the same way share it:
 * `order: response GET /api/session before click button "Checkout"`.
 */
export function signature(fact: Pick<Fact, 'kind' | 'text'>): string {
  const text = fact.text
    .replace(/ #\d+\b/g, '')
    .replace(/ had body [0-9a-f]+$/, ' body')
    .replace(/^the \d+(st|nd|rd|th) (\S+) landed on /, '$2 landed on ');
  return `${fact.kind}: ${text}`;
}

/** Two runs to show side by side: a failing run the lead fact holds in, and a passing run it doesn't. */
export function pickPair(alignment: Alignment, lead: Fact): { failing: number; passing: number } | null {
  const runs = alignment.runs;
  const failing = runs.findIndex((r, i) => r.outcome === 'failed' && lead.runs.has(i));
  const passing = runs.findIndex((r, i) => r.outcome === 'passed' && !lead.runs.has(i));
  const anyPassing = runs.findIndex((r) => r.outcome === 'passed');
  if (failing < 0 || anyPassing < 0) return null;
  return { failing, passing: passing >= 0 ? passing : anyPassing };
}

/** Whether an event of a run is one the fact is about. */
export function isAbout(fact: Fact, event: AlignedEvent, name: string | undefined): boolean {
  return (fact.about ?? []).some((a) => a === `id ${event.id}` || a === name || a === event.key);
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A run's events grouped by the reference window they line up with; `null` for windows the reference lacks. */
function byWindow(run: AlignedRun): Map<number | null, AlignedEvent[]> {
  const groups = new Map<number | null, AlignedEvent[]>();
  for (const e of run.aligned) {
    if (e.kind === 'page') continue;
    const list = groups.get(e.window) ?? [];
    list.push(e);
    groups.set(e.window, list);
  }
  return groups;
}

/** Requests and responses for static files (scripts, styles, images, fonts): left out of the view, counted. */
const isStatic = (e: AlignedEvent) => (e.kind === 'request' || e.kind === 'response' || e.kind === 'requestfailed') && !DATA.has(e.resourceType ?? '');
const DATA = new Set(['document', 'fetch', 'xhr', 'eventsource', 'websocket']);

function eventCell(run: AlignedRun, all: AlignedEvent[], lead: Fact): string {
  const names = new Map<AlignedEvent, string>([...globalNames(run.aligned)].map(([name, e]) => [e, name]));
  const events = all.filter((e) => !isStatic(e) || isAbout(lead, e, names.get(e)));
  const hidden = all.length - events.length;
  if (!events.length && !hidden) return '<td class="none">nothing</td>';
  const items = events.map((e) => {
    const hit = isAbout(lead, e, names.get(e));
    const extra = e.kind === 'response' && e.durationMs !== undefined ? ` <span class="dim">${Math.round(e.durationMs)} ms</span>` : '';
    return `<li${hit ? ' class="hit"' : ''}><span class="t">+${Math.round(e.t)} ms</span> ${escape(describe(e.key))}${e.status !== undefined && e.kind === 'response' ? ` <span class="dim">${e.status}</span>` : ''}${extra}</li>`;
  });
  if (hidden) items.push(`<li class="dim">and ${hidden} request${hidden === 1 ? '' : 's'} or response${hidden === 1 ? '' : 's'} for static files</li>`);
  return `<td><ul>${items.join('')}</ul></td>`;
}

const STYLE = `
:root { color-scheme: light dark; --fg: #1d1d1f; --dim: #6b6b70; --line: #d8d8dc; --hit: #fff1b8; --hit-fg: #5a4300; --bg: #fff; --card: #f6f6f8; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececef; --dim: #9a9aa2; --line: #38383d; --hit: #4a3d0a; --hit-fg: #ffe9a0; --bg: #161618; --card: #1f1f22; } }
body { font: 15px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); margin: 2rem auto; max-width: 72rem; padding: 0 1.25rem; }
h1 { font-size: 1.35rem; margin: 0 0 .25rem; } h2 { font-size: 1.05rem; margin: 2rem 0 .5rem; }
.dim, .t { color: var(--dim); } .t { font-variant-numeric: tabular-nums; display: inline-block; min-width: 5.5em; }
.lead { background: var(--card); border-radius: 8px; padding: 1rem 1.25rem; margin: 1rem 0; }
.lead p { margin: .25rem 0; } .label { font-weight: 600; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; vertical-align: top; padding: .4rem .6rem; border-top: 1px solid var(--line); }
th { font-weight: 600; } th.w { width: 16rem; color: var(--dim); font-weight: 500; }
ul { list-style: none; margin: 0; padding: 0; } li { padding: 1px 4px; border-radius: 4px; font: 13px/1.5 ui-monospace, monospace; }
li.hit { background: var(--hit); color: var(--hit-fg); font-weight: 600; }
td.none { color: var(--dim); font-style: italic; } .small { font-size: 12px; overflow-wrap: anywhere; }
ol li { font: inherit; padding: .2rem 0; }
`;

/** The side-by-side report for one test, as a self-contained page with no scripts or links. */
export function explanationHtml(result: Explanation, { top = 5 } = {}): string {
  const t = result.test;
  const title = `${t.project ? `[${t.project}] ` : ''}${t.titlePath.join(' › ')}`;
  const lead = result.hypotheses[0];
  const parts: string[] = [];
  parts.push(`<h1>${escape(title)}</h1>`);
  parts.push(`<p class="dim">${result.failed} failing and ${result.passed} passing runs from ${result.executions} batch${result.executions === 1 ? '' : 'es'}, under ${result.setting === 'none' ? 'no stress' : escape(result.setting)}.</p>`);
  parts.push('<div class="lead">');
  parts.push(`<p class="label">${escape(headline(result))}</p>`);
  if (lead) {
    parts.push(`<p>${escape(evidence(lead))} q = ${lead.q.toPrecision(2)}; it holds in ${lead.executionsHolding} of ${result.executions} batch${result.executions === 1 ? '' : 'es'}.</p>`);
    if (lead.confidence !== 'strong' && lead.missing.length) parts.push(`<p class="dim">Missing for a strong label: ${escape(lead.missing.join('; '))}.</p>`);
    if (lead.facts.length > 1) parts.push(`<p class="dim">Linked facts, true of nearly the same runs: ${escape(lead.facts.slice(1, 6).map((f) => f.text).join('; '))}${lead.facts.length > 6 ? `; and ${lead.facts.length - 6} more` : ''}.</p>`);
    parts.push('<p class="dim">This is the fact that best tells the failing runs from the passing ones. It isn\'t shown to cause the failure: check it, for instance by making it happen on purpose.</p>');
  }
  parts.push('</div>');

  if (result.environment.length) {
    parts.push('<h2>Environment</h2><table><tr><th>Value</th><th>Failing runs</th><th>Passing runs</th></tr>');
    for (const e of result.environment) for (const v of e.values) parts.push(`<tr><td>${escape(e.label)}: ${escape(v.value)}</td><td>${v.failed}</td><td>${v.passed}</td></tr>`);
    parts.push('</table>');
  }

  const pair = lead && pickPair(result.alignment, lead.lead);
  if (lead && pair && lead.lead.kind !== 'environment') {
    const failing = result.alignment.runs[pair.failing];
    const passing = result.alignment.runs[pair.passing];
    const [fw, pw] = [byWindow(failing), byWindow(passing)];
    parts.push('<h2>A failing run beside a passing one</h2>');
    parts.push(`<p class="dim">Lined up by window: a window opens at each action and each test.step. Highlighted: the events the explanation is about. Requests for static files are counted, not listed.</p>`);
    parts.push(`<p class="dim small">Failing run: ${escape(failing.execution)}/${escape(failing.record)}<br>Passing run: ${escape(passing.execution)}/${escape(passing.record)}</p>`);
    parts.push('<table><tr><th class="w">Window</th><th>Failing run</th><th>Passing run</th></tr>');
    result.alignment.reference.forEach((w, i) => {
      parts.push(`<tr><th class="w">${escape(describe(w.label))}</th>${eventCell(failing, fw.get(i) ?? [], lead.lead)}${eventCell(passing, pw.get(i) ?? [], lead.lead)}</tr>`);
    });
    if (fw.has(null) || pw.has(null)) parts.push(`<tr><th class="w">Not in the reference run</th>${eventCell(failing, fw.get(null) ?? [], lead.lead)}${eventCell(passing, pw.get(null) ?? [], lead.lead)}</tr>`);
    parts.push('</table>');
  }

  const others = result.hypotheses.slice(1, top);
  if (others.length) {
    parts.push('<h2>Other hypotheses</h2><ol start="2">');
    for (const h of others) parts.push(`<li>${escape(h.lead.text)} <span class="dim">(${h.confidence}). ${escape(evidence(h))}</span></li>`);
    parts.push('</ol>');
  }
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(`niddy flake explain: ${title}`)}</title><style>${STYLE}</style></head><body>${parts.join('\n')}</body></html>\n`;
}

export type Cluster = {
  signature: string;
  tests: { id: string; title: string; failureRate: number; confidence: Assessed['confidence'] }[];
  /** Tests affected × their mean failure rate: the ranking. */
  score: number;
  /** Files every test of the cluster touched and no stable test did (history.ts); null without a map. */
  files?: string[] | null;
};

/** Groups tests whose most likely explanation reads the same. Tests with no explanation aren't clustered. */
export function clusterTests(results: readonly Explanation[]): Cluster[] {
  const by = new Map<string, Cluster>();
  for (const r of results) {
    const top = r.hypotheses[0];
    if (!top || !isExplanation(top)) continue;
    const key = signature(top.lead);
    const cluster = by.get(key) ?? { signature: key, tests: [], score: 0 };
    const runs = r.failed + r.passed;
    cluster.tests.push({ id: r.test.id, title: `${r.test.project ? `[${r.test.project}] ` : ''}${r.test.titlePath.join(' › ')}`, failureRate: runs ? r.failed / runs : 0, confidence: top.confidence });
    by.set(key, cluster);
  }
  for (const c of by.values()) c.score = c.tests.length * (c.tests.reduce((sum, t) => sum + t.failureRate, 0) / c.tests.length);
  return [...by.values()].sort((a, b) => b.score - a.score || a.signature.localeCompare(b.signature));
}
