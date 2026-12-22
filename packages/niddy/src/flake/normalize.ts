// Normalization: turns one attempt's event recording into events that can be compared with
// another attempt's. What differs between two runs only because time passed or the server handed
// out another ID mustn't look like a difference:
//
//   - Dates and times (ISO dates and timestamps, written-out dates, epoch milliseconds) become <date>.
//   - IDs (UUIDs, long hex, long numbers, letters-and-digits tokens) are renamed in order of first
//     appearance within the run: the first is <id1>, the next <id2>, and the same ID keeps its name,
//     so "created <id1>, then opened <id1>" still says it was the same one.
//   - URLs become templates: an ID-like path segment becomes :id, query parameters were already
//     cut to their names by the recorder, and the order of the names is sorted.
//   - Headers are cut to an allowlist for comparison (by default only content-type), with
//     parameters such as charset dropped.
//   - Timing stays: `t` (from the test's start) and response durations are data, because timing is
//     often the cause.
//
// Each event also gets a key: what it is, without its timing, the thing runs are lined up by.

import type { EventsFile, RecordedEvent, StateEntry } from '../events.ts';

const DATE_PATTERNS: RegExp[] = [
  // 2026-12-22, 2026-12-22T10:00:00.000Z, 2026-12-22 10:00
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g,
  // Tue Dec 22 2026 10:00:00 GMT+0000 (Coordinated Universal Time)
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]* (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? \d{4}(?: \d{2}:\d{2}(?::\d{2})?(?: GMT[+-]\d{4})?(?: \([^)]*\))?)?/g,
  // Tuesday, December 22 · December 22, 2026 · 22 December 2026
  /\b(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? )?(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?:, \d{4})?\b/g,
  /\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December)(?: \d{4})?\b/g,
  // 12/22/2026, 22.12.2026
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{4}\b/g,
  // 10:00:00, 10:00 PM
  /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?\b/g,
  // Epoch milliseconds or seconds from 2001 to 2286.
  /\b1\d{12}\b|\b1\d{9}\b/g,
];

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi;
const LONG_NUMBER = /\b\d{5,}\b/g;
// Letters and digits mixed, 8 or more: order numbers, tokens, generated keys.
const TOKEN = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{8,}\b/g;

/** Replaces dates and times with <date>. */
export function normalizeDates(s: string): string {
  let out = s;
  for (const pattern of DATE_PATTERNS) out = out.replace(pattern, '<date>');
  return out;
}

/** Renames IDs within one run, consistently. One instance per run. */
export class IdNames {
  private names = new Map<string, string>();

  name(id: string): string {
    let name = this.names.get(id);
    if (!name) {
      name = `<id${this.names.size + 1}>`;
      this.names.set(id, name);
    }
    return name;
  }

  /** `s` with its dates as <date> and its IDs renamed. */
  text(s: string): string {
    let out = normalizeDates(s);
    for (const pattern of [UUID, HEX, LONG_NUMBER, TOKEN]) out = out.replace(pattern, (m) => (/^<id\d+>$/.test(m) ? m : this.name(m)));
    return out;
  }
}

const ID_SEGMENT = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[0-9a-f]*\d)[0-9a-f]{8,}|(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{12,}|<[a-z]+>)$/i;

/**
 * A recorded URL (scheme, host, path, query names) as a template: ID-like path segments become
 * :id, dates <date>, and the query names are sorted. The host stays, as two hosts are two services.
 */
export function urlTemplate(url: string): string {
  const match = /^([a-z][a-z0-9+.-]*:\/\/[^/?]*)([^?]*)(\?.*)?$/i.exec(url);
  if (!match) return url;
  const [, origin, pathname, query] = match;
  const segments = pathname.split('/').map((segment) => (segment && ID_SEGMENT.test(segment) ? ':id' : normalizeDates(segment)));
  const names = query ? `?${query.slice(1).split('&').filter(Boolean).sort().join('&')}` : '';
  return `${origin}${segments.join('/')}${names}`;
}

/** The URL's template without its origin, for display: /api/session?token. Keys keep the origin. */
export function shortUrl(template: string): string {
  return template.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?]*/i, '') || '/';
}

export type NormalizeOptions = {
  /** Headers compared between runs. Default: content-type. */
  headers?: string[];
};

export type NormalEvent = {
  /** Milliseconds from the test's start. */
  t: number;
  kind: RecordedEvent['kind'];
  page: number | null;
  /** What the event is, without its timing: runs are lined up by it. */
  key: string;
  /** A response: the status, the allowlisted headers, the body's hash and the browser's timing. */
  status?: number;
  headers?: Record<string, string>;
  bodyHash?: string;
  durationMs?: number;
  /** A response or a failed request: the key of its request. */
  request?: string;
  /** A request, response or failed request: Playwright's resource type, such as fetch or document. */
  resourceType?: string;
  /** An action: what it landed on, as described in its key. */
  target?: string;
};

export type NormalState = { kind: 'cookie' | 'local' | 'session'; key: string } & StateEntry;

export type NormalRun = {
  events: NormalEvent[];
  state: NormalState[];
};

/** How an action's target reads in a key: button "Check out" [testid=checkout]. */
export function describeTarget(target: { tag: string; role?: string; testId?: string; id?: string; name?: string; type?: string; text?: string }, ids: IdNames): string {
  const parts = [target.role ?? (target.tag || 'document')];
  if (target.text) parts.push(JSON.stringify(ids.text(target.text)));
  if (target.testId) parts.push(`[testid=${ids.text(target.testId)}]`);
  else if (target.id) parts.push(`#${ids.text(target.id)}`);
  else if (target.name) parts.push(`[name=${ids.text(target.name)}]`);
  if (target.type) parts.push(`[type=${target.type}]`);
  return parts.join(' ');
}

/** One attempt's event recording, normalized. */
export function normalizeEvents(file: Pick<EventsFile, 'events' | 'state'>, options: NormalizeOptions = {}): NormalRun {
  const allow = (options.headers ?? ['content-type']).map((h) => h.toLowerCase());
  const ids = new IdNames();
  const requests = new Map<number, { key: string; resourceType: string }>();
  const headers = (all: Record<string, string>) => {
    const kept: Record<string, string> = {};
    for (const [name, value] of Object.entries(all)) if (allow.includes(name)) kept[name] = name === 'content-type' ? value.split(';')[0].trim().toLowerCase() : ids.text(value);
    return kept;
  };
  const events: NormalEvent[] = [];
  for (const e of [...file.events].sort((a, b) => a.t - b.t)) {
    const base = { t: e.t, kind: e.kind, page: e.page };
    switch (e.kind) {
      case 'page':
        events.push({ ...base, key: e.opener === null ? 'page opened' : 'popup opened' });
        break;
      case 'navigation':
        events.push({ ...base, key: `navigate ${urlTemplate(e.url)}` });
        break;
      case 'load':
        events.push({ ...base, key: e.event });
        break;
      case 'request': {
        const key = `${e.method} ${urlTemplate(e.url)}`;
        requests.set(e.id, { key, resourceType: e.resourceType });
        events.push({ ...base, key: `request ${key}`, resourceType: e.resourceType });
        break;
      }
      case 'response': {
        const request = requests.get(e.id)?.key ?? 'unknown request';
        events.push({
          ...base,
          key: `response ${request}`,
          request,
          resourceType: requests.get(e.id)?.resourceType ?? 'other',
          status: e.status,
          headers: headers(e.headers),
          ...(e.bodyHash ? { bodyHash: e.bodyHash } : {}),
          ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
        });
        break;
      }
      case 'requestfailed': {
        const request = requests.get(e.id)?.key ?? 'unknown request';
        events.push({ ...base, key: `failed ${request}: ${ids.text(e.failure)}`, request, resourceType: requests.get(e.id)?.resourceType ?? 'other' });
        break;
      }
      case 'console':
        events.push({ ...base, key: `console.${e.level} ${ids.text(e.text)}` });
        break;
      case 'pageerror':
        events.push({ ...base, key: `page error ${e.name}: ${ids.text(e.message)}` });
        break;
      case 'step':
        events.push({ ...base, key: `${e.phase === 'begin' ? 'step' : 'end of step'} ${JSON.stringify(ids.text(e.title))}` });
        break;
      case 'action': {
        const target = describeTarget(e.target, ids);
        events.push({ ...base, key: `${e.type}${e.key ? ` ${e.key}` : ''} ${target}`, target });
        break;
      }
    }
  }
  const state: NormalState[] = [
    ...file.state.cookies.map((c) => ({ kind: 'cookie' as const, key: `${c.domain}${c.path} ${c.name}`, start: c.start, end: c.end, changed: c.changed })),
    ...file.state.storage.map((s) => ({ kind: s.area, key: `${s.origin} ${s.key}`, start: s.start, end: s.end, changed: s.changed })),
  ];
  return { events, state };
}
