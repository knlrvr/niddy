// `niddy flake verify`: tests an explanation by intervening. If "the click came before the
// membership response" explains the failures, delaying that response should make the test fail
// more often. A control batch runs as is, an intervention batch with the delay, and a one-sided
// Fisher's exact test asks whether the intervention batch failed more.
//
// The result is "supported" or "not supported", never proof: a delay can make a test fail for
// another reason (a timeout the delay alone exceeds), and a cause the delay doesn't reach is "not
// supported" without being wrong.

import type { Fact } from './facts.ts';
import type { Intervention } from '../intervene.ts';
import { fisherOneSided } from './stats.ts';

export const VERIFY_ALPHA = 0.05;
/** How much more often the intervention batches must fail, as a share of runs. */
export const MIN_INCREASE = 0.15;
export const DEFAULT_RUNS = 30;
/** A control that fails this often leaves little room for the intervention to show anything. */
export const CEILING = 0.75;
export const DEFAULT_DELAY_MS = 500;

/** A URL template's path as a regular expression: `:id` and `<date>` segments match any segment. */
export function pathPattern(template: string): string {
  const pathname = template.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?]*/i, '').replace(/\?.*$/, '') || '/';
  const parts = pathname.split('/').map((segment) => (segment === ':id' || /^<[a-z]+>$/.test(segment) ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/<date>/g, '[^/]+')));
  return `^${parts.join('/')}$`;
}

/** `GET /api/member` or `GET http://host/api/member` as an intervention's method and path. */
export function parseTarget(target: string): { method: string | null; path: string } {
  const m = /^(?:([A-Z]+)\s+)?(\S+)$/.exec(target.trim());
  if (!m) throw new Error(`--delay takes "<METHOD> <path>", such as "GET /api/member", not "${target}"`);
  return { method: m[1] ?? null, path: pathPattern(m[2]) };
}

/**
 * The intervention an explanation suggests, or null if it suggests none niddy can make: for
 * "A before response B", delay B; for "B slower than in passing runs", delay B.
 */
export function suggestIntervention(lead: Pick<Fact, 'kind' | 'about'>, ms = DEFAULT_DELAY_MS): (Intervention & { target: string }) | null {
  const about = lead.about ?? [];
  const request = (name: string | undefined) => {
    const m = name && /^(?:response|request) ([A-Z]+) (\S+?)(?: #\d+)?$/.exec(name);
    return m ? { method: m[1], template: m[2] } : null;
  };
  const target = lead.kind === 'order' ? request(about[1]) : lead.kind === 'timing' ? request(about[0]) : null;
  if (!target) return null;
  const shortPath = target.template.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?]*/i, '').replace(/\?.*$/, '') || '/';
  return { delay: { method: target.method, path: pathPattern(target.template), ms }, target: `${target.method} ${shortPath}` };
}

export type Batch = { passed: number; failed: number };
export type Verdict = { supported: boolean; p: number; control: Batch; intervened: Batch; increase: number; nearCeiling: boolean };

/** Whether the intervention batch failed significantly, and substantially, more than the control. */
export function verdict(control: Batch, intervened: Batch): Verdict {
  const rate = (b: Batch) => (b.passed + b.failed ? b.failed / (b.passed + b.failed) : 0);
  const p = fisherOneSided(intervened.failed, intervened.passed, control.failed, control.passed);
  const increase = rate(intervened) - rate(control);
  return { supported: p < VERIFY_ALPHA && increase >= MIN_INCREASE, p, control, intervened, increase, nearCeiling: rate(control) >= CEILING };
}
