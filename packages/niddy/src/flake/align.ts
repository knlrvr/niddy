// Alignment: lines a flaky test's runs up against each other, so the same thing in two runs gets
// the same name, whatever its timing.
//
//   1. Windows. Each user action and each test.step start opens a new window, so a run reads as
//      "before anything was done", then "after click Reserve", and so on. Window 0 is the start.
//   2. Windows across runs. One run is the reference: of the runs whose sequence of window openers
//      is the most common, the one with the most windows. Every run's sequence of openers is
//      aligned to the reference's with Needleman–Wunsch, so a run that stopped early, or did one
//      action more, still has its other windows matched.
//   3. Events within a window. Network events are matched by key and occurrence: the second
//      `response GET /api/cart` of a window is the same event in every run. Console, navigation,
//      load, page error and step events are aligned as sequences (Needleman–Wunsch on their keys)
//      against the reference's window, so one message more doesn't shift the rest.
//
// Every event then has an `id`, the same in every run that has it, made of its window and what
// it is: `w2 click button "Reserve" › response GET /api/member #1`. An event the reference never
// had keeps an id of its own, so its presence can still be counted.

import type { NormalEvent } from './normalize.ts';
import type { FlakeRun } from './runs.ts';

type Step = 'match' | 'gapA' | 'gapB';

/**
 * Needleman–Wunsch global alignment of `a` and `b`. Returns pairs of indexes, in order: both
 * set for a match, one null for an item only one side has. Equal items score `match`, unequal
 * ones `mismatch`, a gap `gap`; with the defaults, unequal items are never paired.
 */
export function needlemanWunsch<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean = (x, y) => x === y, scores = { match: 2, mismatch: -3, gap: -1 }): [number | null, number | null][] {
  const n = a.length;
  const m = b.length;
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const step: Step[][] = Array.from({ length: n + 1 }, () => new Array<Step>(m + 1).fill('match'));
  for (let i = 1; i <= n; i++) {
    score[i][0] = i * scores.gap;
    step[i][0] = 'gapB';
  }
  for (let j = 1; j <= m; j++) {
    score[0][j] = j * scores.gap;
    step[0][j] = 'gapA';
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diagonal = score[i - 1][j - 1] + (same(a[i - 1], b[j - 1]) ? scores.match : scores.mismatch);
      const up = score[i - 1][j] + scores.gap;
      const left = score[i][j - 1] + scores.gap;
      // Ties go to the diagonal, then to keeping a's item, so the result doesn't depend on chance.
      if (diagonal >= up && diagonal >= left) {
        score[i][j] = diagonal;
        step[i][j] = 'match';
      } else if (up >= left) {
        score[i][j] = up;
        step[i][j] = 'gapB';
      } else {
        score[i][j] = left;
        step[i][j] = 'gapA';
      }
    }
  }
  const pairs: [number | null, number | null][] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const s = i > 0 && j > 0 ? step[i][j] : i > 0 ? 'gapB' : 'gapA';
    if (s === 'match') {
      // A mismatched pair is two items, each on its own.
      if (same(a[i - 1], b[j - 1])) pairs.push([i - 1, j - 1]);
      else pairs.push([null, j - 1], [i - 1, null]);
      i--;
      j--;
    } else if (s === 'gapB') {
      pairs.push([i - 1, null]);
      i--;
    } else {
      pairs.push([null, j - 1]);
      j--;
    }
  }
  return pairs.reverse();
}

export type Window = {
  /** The key of the action or step that opened it; 'start' for the first. */
  opener: string;
  /** When it opened, from the test's start. */
  t: number;
  events: NormalEvent[];
};

const opens = (e: NormalEvent) => e.kind === 'action' || (e.kind === 'step' && e.key.startsWith('step '));

/** Splits a run's events into windows, at each action and each test.step start. */
export function splitWindows(events: readonly NormalEvent[]): Window[] {
  const windows: Window[] = [{ opener: 'start', t: 0, events: [] }];
  for (const e of events) {
    if (opens(e)) windows.push({ opener: e.key, t: e.t, events: [] });
    windows[windows.length - 1].events.push(e);
  }
  return windows;
}

const NETWORK = new Set(['request', 'response', 'requestfailed']);

export type AlignedEvent = NormalEvent & {
  /** The same in every run that has this event. */
  id: string;
  /** The reference's window this event is in, or null for a window the reference doesn't have. */
  window: number | null;
  /** The window's label: `w2 click button "Reserve"`, or `extra click …` for one only some runs have. */
  windowLabel: string;
};

export type AlignedRun = FlakeRun & {
  windows: Window[];
  /** For each of this run's windows, the reference's window it lines up with, or null. */
  windowMap: (number | null)[];
  aligned: AlignedEvent[];
};

export type Alignment = {
  /** The reference run's windows: what every other run is lined up against. */
  reference: { label: string; opener: string }[];
  runs: AlignedRun[];
};

const label = (index: number, opener: string) => (index === 0 ? 'w0 start' : `w${index} ${opener}`);

/** The run to align against: one whose window openers are the most common sequence, with the most windows. */
function pickReference(windowed: Window[][]): number {
  const signature = (w: Window[]) => w.map((x) => x.opener).join('\n');
  const counts = new Map<string, number>();
  for (const w of windowed) counts.set(signature(w), (counts.get(signature(w)) ?? 0) + 1);
  let best = 0;
  for (let i = 1; i < windowed.length; i++) {
    const [a, b] = [windowed[i], windowed[best]];
    const byCount = counts.get(signature(a))! - counts.get(signature(b))!;
    if (byCount > 0 || (byCount === 0 && a.length > b.length)) best = i;
  }
  return best;
}

/** Lines `runs` up: windows, then events within them. */
export function alignRuns(runs: readonly FlakeRun[]): Alignment {
  if (!runs.length) return { reference: [], runs: [] };
  const windowed = runs.map((r) => splitWindows(r.events));
  const ref = windowed[pickReference(windowed)];
  const reference = ref.map((w, i) => ({ label: label(i, w.opener), opener: w.opener }));

  // The reference's sequence events per window, to align each run's against.
  const sequenceOf = (w: Window) => w.events.filter((e) => !NETWORK.has(e.kind));
  const refSequences = ref.map((w) => sequenceOf(w).map((e) => e.key));

  const aligned = runs.map((run, r) => {
    const windows = windowed[r];
    const windowMap: (number | null)[] = new Array(windows.length).fill(null);
    for (const [mine, theirs] of needlemanWunsch(
      windows.map((w) => w.opener),
      ref.map((w) => w.opener),
    )) {
      if (mine !== null && theirs !== null) windowMap[mine] = theirs;
    }
    const events: AlignedEvent[] = [];
    windows.forEach((w, i) => {
      const refIndex = windowMap[i];
      const windowLabel = refIndex === null ? `extra ${w.opener}` : reference[refIndex].label;
      const occurrence = new Map<string, number>();
      // Network events: by key and occurrence within the window.
      const network = new Map<NormalEvent, string>();
      for (const e of w.events.filter((x) => NETWORK.has(x.kind))) {
        const n = (occurrence.get(e.key) ?? 0) + 1;
        occurrence.set(e.key, n);
        network.set(e, `${windowLabel} › ${e.key} #${n}`);
      }
      // The rest: aligned to the reference window's sequence, if there is one.
      const sequence = sequenceOf(w);
      const ids = new Map<NormalEvent, string>();
      const refKeys = refIndex === null ? [] : refSequences[refIndex];
      const refOccurrence = refKeys.map((k, j) => refKeys.slice(0, j + 1).filter((x) => x === k).length);
      const extra = new Map<string, number>();
      for (const [mine, theirs] of needlemanWunsch(
        sequence.map((e) => e.key),
        refKeys,
      )) {
        if (mine === null) continue;
        const e = sequence[mine];
        if (theirs !== null) ids.set(e, `${windowLabel} › ${e.key} #${refOccurrence[theirs]}`);
        else {
          const n = (extra.get(e.key) ?? 0) + 1;
          extra.set(e.key, n);
          ids.set(e, `${windowLabel} › ${e.key} #extra${n}`);
        }
      }
      for (const e of w.events) events.push({ ...e, id: network.get(e) ?? ids.get(e)!, window: refIndex, windowLabel });
    });
    return { ...run, windows, windowMap, aligned: events };
  });
  return { reference, runs: aligned };
}
