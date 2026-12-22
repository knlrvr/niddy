// Facts and hypotheses: what tells a flaky test's failing runs from its passing ones.
//
// Each aligned run (align.ts) becomes a set of facts, each a plain statement that is true or not
// of the run:
//
//   presence  an event happened (or didn't, when most passing runs have it): "a page error
//             TypeError: … happened", "no response GET /api/cart"
//   value     what an event carried: a response's status or body, or what the n-th click landed
//             on: "the 3rd click landed on dialog [testid=dialog-backdrop]"
//   order     which of two events came first: "click button "Reserve" before response GET
//             /api/member". Order facts catch races, the most common flake pattern.
//   timing    a response slower than the passing runs' 95th percentile, or not back by the time
//             the run ended, having waited that long
//   state     how the run started: a cookie or storage key there at the start, the tests that
//             ran before it in the same worker
//
// Events are compared run to run by a global name, their key and occurrence in the run (the 2nd
// `response GET /api/cart`), for order, timing and value, since a late event changes window; and by
// their aligned id (window and key) for presence.
//
// A fact true of the same runs as another says nothing more, and facts from one run are often
// linked (a slow response, then late hydration, then a late button). So facts true of nearly the
// same runs are grouped into one hypothesis, and hypotheses, not facts, are what get ranked and
// tested. A hypothesis is led by its most telling fact: the kind weighted highest, then the
// earliest window.

import type { AlignedEvent, Alignment } from './align.ts';

export type FactKind = 'environment' | 'order' | 'timing' | 'value' | 'state' | 'presence';

/** How much a kind of fact counts. Order and timing are most often causes; presence most often a symptom. */
export const KIND_WEIGHT: Record<FactKind, number> = { environment: 1, order: 1, timing: 1, value: 0.8, state: 0.8, presence: 0.6 };
/**
 * Between kinds of the same weight, which leads a hypothesis: where the run ran first (environment.ts),
 * then what the app did, then how the run started.
 */
const KIND_ORDER: FactKind[] = ['environment', 'order', 'timing', 'value', 'state', 'presence'];

export type Fact = {
  /** Stable across runs: what the fact says, as a key. */
  id: string;
  kind: FactKind;
  /** The fact in words, for a report. */
  text: string;
  /** The reference window the fact is about (its earliest event), for ranking earlier facts first. */
  window: number;
  /** The indexes, into the alignment's runs, of the runs it's true of. */
  runs: Set<number>;
  /** The events it's about, by global name (globalNames) or, for presence, `id <aligned id>`: for a report to point at. */
  about?: string[];
};

/** Responses to these are the app talking to its server; anything else is a static file. */
const DATA = new Set(['document', 'fetch', 'xhr', 'eventsource', 'websocket']);

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** How an event reads in a fact: the key with its URL's origin left out. */
export function describe(key: string): string {
  return key.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^/?\s]+(?=[/?])/gi, '');
}

/** Every event of a run by its global name: key and occurrence in the whole run. */
export function globalNames(events: readonly AlignedEvent[]): Map<string, AlignedEvent> {
  const named = new Map<string, AlignedEvent>();
  const seen = new Map<string, number>();
  for (const e of events) {
    const n = (seen.get(e.key) ?? 0) + 1;
    seen.set(e.key, n);
    named.set(n === 1 ? e.key : `${e.key} #${n}`, e);
  }
  return named;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

const median = (values: number[]) => percentile(values, 0.5);

/** A run's end, from the test's start: its last event or its duration, whichever is later. */
const endOf = (run: Alignment['runs'][number]) => Math.max(run.durationMs, ...run.aligned.map((e) => e.t));

/** The facts of every run in an alignment. */
export function extractFacts(alignment: Alignment): Fact[] {
  const { runs } = alignment;
  const facts = new Map<string, Fact>();
  const add = (id: string, kind: FactKind, text: string, window: number | null, run: number, about: string[] = []) => {
    let fact = facts.get(id);
    if (!fact) {
      fact = { id, kind, text, window: window ?? alignment.reference.length, runs: new Set(), about };
      facts.set(id, fact);
    }
    fact.window = Math.min(fact.window, window ?? alignment.reference.length);
    fact.runs.add(run);
  };
  const passing = runs.map((r, i) => (r.outcome === 'passed' ? i : -1)).filter((i) => i >= 0);
  const named = runs.map((r) => globalNames(r.aligned));

  // Presence: every aligned event, and the absence of one most passing runs have, in a run that
  // went on long enough to have it: an event a failing run never reached isn't missing, the run
  // just ended first, and would only be a symptom.
  const presentIn = new Map<string, { runs: number[]; t: number[]; window: number | null; key: string }>();
  runs.forEach((run, i) => {
    for (const e of run.aligned) {
      if (e.kind === 'page' || e.kind === 'step') continue;
      const entry = presentIn.get(e.id) ?? { runs: [], t: [], window: e.window, key: e.key };
      if (!entry.runs.includes(i)) entry.runs.push(i);
      if (run.outcome === 'passed') entry.t.push(e.t);
      presentIn.set(e.id, entry);
    }
  });
  for (const [id, entry] of presentIn) {
    for (const i of entry.runs) add(`present ${id}`, 'presence', `${describe(entry.key)} happened`, entry.window, i, [`id ${id}`]);
    const inPassing = entry.runs.filter((i) => runs[i].outcome === 'passed').length;
    if (passing.length && inPassing / passing.length >= 0.5) {
      const typical = median(entry.t);
      runs.forEach((run, i) => {
        if (!entry.runs.includes(i) && endOf(run) > typical) add(`absent ${id}`, 'presence', `no ${describe(entry.key)}`, entry.window, i, [`id ${id}`]);
      });
    }
  }

  // Value: a response's status and body, and what each click or other action landed on.
  runs.forEach((run, i) => {
    const actionCounts = new Map<string, number>();
    for (const e of run.aligned) {
      if (e.kind === 'response' && DATA.has(e.resourceType ?? '')) {
        const name = [...named[i]].find(([, x]) => x === e)![0];
        add(`status ${name} ${e.status}`, 'value', `${describe(name)} was ${e.status}`, e.window, i, [name]);
        if (e.bodyHash) add(`body ${name} ${e.bodyHash}`, 'value', `${describe(name)} had body ${e.bodyHash.slice(0, 8)}`, e.window, i, [name]);
      }
      if (e.kind === 'action') {
        const type = e.key.split(' ')[0];
        const n = (actionCounts.get(type) ?? 0) + 1;
        actionCounts.set(type, n);
        add(`target ${type} ${n} ${e.target}`, 'value', `the ${ordinal(n)} ${type} landed on ${e.target}`, e.window, i, [`id ${e.id}`]);
      }
    }
  });

  // Order: of every two events that matter (actions, navigations, page errors, and responses
  // from the app's server), which came first. Only events most runs on both sides have: if one
  // side lacks an event, what differs is its presence, not the order.
  const failing = runs.map((r, i) => (r.outcome === 'failed' ? i : -1)).filter((i) => i >= 0);
  const common = (name: string) => [passing, failing].every((side) => side.length > 0 && side.filter((i) => named[i].has(name)).length / side.length >= 0.5);
  const matters = (e: AlignedEvent) => e.kind === 'action' || e.kind === 'navigation' || e.kind === 'pageerror' || (e.kind === 'response' && DATA.has(e.resourceType ?? ''));
  const commonNames = new Map<string, boolean>();
  const isCommon = (name: string) => commonNames.get(name) ?? (commonNames.set(name, common(name)), commonNames.get(name)!);
  runs.forEach((run, i) => {
    const events = [...named[i]].filter(([name, e]) => matters(e) && isCommon(name));
    for (let a = 0; a < events.length; a++) {
      for (let b = a + 1; b < events.length; b++) {
        const [[nameA, eA], [nameB, eB]] = nameAOrder(events[a], events[b]);
        if (eA.t === eB.t) continue;
        const [first, second] = eA.t < eB.t ? [nameA, nameB] : [nameB, nameA];
        const windows = [eA.window, eB.window].filter((w): w is number => w !== null);
        add(`order ${first} < ${second}`, 'order', `${describe(first)} before ${describe(second)}`, windows.length ? Math.min(...windows) : null, i, [first, second]);
      }
    }
  });

  // Timing: a response from the app's server slower than the passing runs' 95th percentile, or a
  // request with no response that had already waited longer than that when the run ended.
  const durations = new Map<string, number[]>();
  for (const i of passing) {
    for (const e of named[i].values()) if (e.kind === 'response' && e.durationMs !== undefined) durations.set(e.request!, [...(durations.get(e.request!) ?? []), e.durationMs]);
  }
  runs.forEach((run, i) => {
    const answered = new Set<AlignedEvent>();
    const pending: AlignedEvent[] = [];
    for (const e of run.aligned) {
      if (e.kind === 'request' && DATA.has(e.resourceType ?? '')) pending.push(e);
      if (e.kind === 'response' || e.kind === 'requestfailed') {
        const request = pending.find((p) => `request ${e.request}` === p.key && !answered.has(p));
        if (request) answered.add(request);
      }
    }
    for (const e of named[i].values()) {
      if (e.kind !== 'response' || e.durationMs === undefined || !DATA.has(e.resourceType ?? '')) continue;
      const passed = durations.get(e.request!);
      if (passed && passed.length >= 3 && e.durationMs > percentile(passed, 0.95)) add(`slow ${e.request}`, 'timing', `${describe(e.request!)} slower than in passing runs`, e.window, i, [`request ${e.request}`, `response ${e.request}`]);
    }
    const end = endOf(run);
    for (const request of pending.filter((p) => !answered.has(p))) {
      const key = request.key.slice('request '.length);
      const passed = durations.get(key);
      if (passed && passed.length >= 3 && end - request.t > percentile(passed, 0.95)) add(`slow ${key}`, 'timing', `${describe(key)} slower than in passing runs`, request.window, i, [`request ${key}`, `response ${key}`]);
    }
  });

  // State: what the run started with.
  runs.forEach((run, i) => {
    for (const s of run.state) {
      if (s.start) add(`state ${s.kind} ${s.key}`, 'state', `started with ${s.kind === 'cookie' ? 'the cookie' : `${s.kind} storage key`} ${s.key}`, 0, i);
    }
    for (const earlier of run.earlierTestsInWorker) add(`after ${earlier}`, 'state', `ran after test ${earlier} in the same worker`, 0, i);
    if (!run.earlierTestsInWorker.length) add('first in worker', 'state', 'ran first in its worker', 0, i);
  });

  return [...facts.values()];
}

/** The two events of a pair in a fixed order, so the same pair always makes the same fact id. */
function nameAOrder<T>(a: [string, T], b: [string, T]): [[string, T], [string, T]] {
  return a[0] < b[0] ? [a, b] : [b, a];
}

export type Hypothesis = {
  /** The fact that leads it, by kind weight and then window. */
  lead: Fact;
  /** Every fact in it, lead first. */
  facts: Fact[];
  /** Failing and passing runs the lead is true of, and how many there were of each. */
  failing: { with: number; of: number };
  passing: { with: number; of: number };
  /** F − P: the share of failing runs with it, less the share of passing runs. */
  effect: number;
  /** effect · kind weight · (1 − ¼ · window / windows): the ranking. */
  score: number;
};

/** The share of `of` runs a set holds. */
function share(runs: Set<number>, of: number[]): number {
  return of.length ? of.filter((i) => runs.has(i)).length / of.length : 0;
}

/** Jaccard similarity of two run sets. */
function similarity(a: Set<number>, b: Set<number>): number {
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / (a.size + b.size - both || 1);
}

/**
 * Groups facts into hypotheses and ranks them. Only facts more common in failing runs than in
 * passing ones are kept. Facts true of nearly the same runs (Jaccard similarity of 0.9 or more)
 * join the same hypothesis, taken strongest first.
 */
export function groupHypotheses(alignment: Alignment, facts: Fact[], { linked = 0.9 } = {}): Hypothesis[] {
  const failingRuns = alignment.runs.map((r, i) => (r.outcome === 'failed' ? i : -1)).filter((i) => i >= 0);
  const passingRuns = alignment.runs.map((r, i) => (r.outcome === 'passed' ? i : -1)).filter((i) => i >= 0);
  const windows = Math.max(1, alignment.reference.length);
  const scored = facts
    .map((fact) => {
      const effect = share(fact.runs, failingRuns) - share(fact.runs, passingRuns);
      // Earlier windows count more, but gently: a later fact that separates the runs better still wins.
      return { fact, effect, score: effect * KIND_WEIGHT[fact.kind] * (1 - (0.25 * Math.min(fact.window, windows)) / windows) };
    })
    .filter((s) => s.effect > 0)
    .sort((a, b) => b.score - a.score || a.fact.window - b.fact.window || a.fact.id.localeCompare(b.fact.id));

  const groups: { members: typeof scored }[] = [];
  for (const s of scored) {
    const group = groups.find((g) => similarity(g.members[0].fact.runs, s.fact.runs) >= linked);
    if (group) group.members.push(s);
    else groups.push({ members: [s] });
  }
  return groups
    .map(({ members }) => {
      const lead = [...members].sort((a, b) => KIND_WEIGHT[b.fact.kind] - KIND_WEIGHT[a.fact.kind] || KIND_ORDER.indexOf(a.fact.kind) - KIND_ORDER.indexOf(b.fact.kind) || a.fact.window - b.fact.window || b.score - a.score)[0];
      const count = (of: number[]) => ({ with: of.filter((i) => lead.fact.runs.has(i)).length, of: of.length });
      const best = Math.max(...members.map((m) => m.score));
      return {
        lead: lead.fact,
        facts: [lead.fact, ...members.filter((m) => m !== lead).map((m) => m.fact)],
        failing: count(failingRuns),
        passing: count(passingRuns),
        effect: lead.effect,
        score: best,
      };
    })
    .sort((a, b) => b.score - a.score || a.lead.window - b.lead.window);
}
