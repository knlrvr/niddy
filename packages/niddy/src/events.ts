// Event and state recording, for Explain. Off unless a project turns it on:
//
//   use: { niddyEvents: { headers: ['content-type', 'x-request-id'], redact: { text: (s) => s.replace(/acct-\d+/g, '<account>') } } }
//
// Each attempt then gets <niddyOutDir>/runs/<run>/events/<record name>: the test's actions (as
// the page saw them), navigations, request and response metadata, console messages, page errors,
// and which cookies and storage keys there were at the start and the end, and whether they
// changed. It's what Explain compares between passing and failing runs.
//
// Nothing reaches the file without passing redaction, in this order:
//   1. the project's own hooks (`redact`), which see the raw value;
//   2. niddy's rules, which always run after them, so no hook can undo them: URLs lose their
//      query values, fragment and credentials; emails, bearer tokens, JWTs, long secrets and card
//      numbers are replaced.
// Headers are kept only from an allowlist, and never Authorization, Cookie or Set-Cookie.
// Response bodies are hashed (fetch and XHR only), and kept as text only for URLs the project
// names. Cookie and storage values are never written: they're hashed in memory to tell whether
// they changed, and only that answer is kept. Input values and typed characters are never read.
//
// Only the test's own context is recorded, and in it only the top frame's actions and storage.

import crypto from 'node:crypto';
import type { BrowserContext, ConsoleMessage, Page, Request, Response, WebError } from '@playwright/test';
import { globToRegExp } from './config.ts';
import { withoutUrlSecrets } from './privacy.ts';

/** Version of the events file format. */
export const EVENTS_SCHEMA = 2;
/** Version of niddy's own redaction rules, part of every policy ID. */
export const REDACTION_RULES = 2;

/** Where a piece of text came from, for `redact.text`. */
export type TextSource = 'console' | 'error' | 'action' | 'step' | 'storage-key' | 'cookie-name';

export type NiddyEventOptions = {
  /** Header names (any case) whose values are kept, on requests and responses. Default: content-type, content-length, cache-control. */
  headers?: string[];
  /** URL path globs, such as '/api/flags', whose response bodies are kept as text, up to 4 KB. Default: none. */
  bodies?: string[];
  /** Hash fetch and XHR response bodies, so runs can tell different responses apart. Default: true. */
  hashBodies?: boolean;
  /** Event files older than this many days are deleted at the start of a run, from every run folder. Default: 14. */
  retainDays?: number;
  /** Your own redaction, run before niddy's. Each sees the raw value; whatever it returns still goes through niddy's rules. */
  redact?: {
    url?: (url: string) => string;
    /** Return null to drop the header. Only allowlisted headers get here. */
    header?: (name: string, value: string) => string | null;
    text?: (text: string, source: TextSource) => string;
    /** Only bodies `bodies` names get here. */
    body?: (body: string, url: string) => string;
  };
};

export const DEFAULT_HEADERS: readonly string[] = ['content-type', 'content-length', 'cache-control'];
export const DEFAULT_RETAIN_DAYS = 14;
/** Headers that carry credentials. niddy refuses to keep them, whatever the allowlist says. */
export const REFUSED_HEADERS: readonly string[] = ['authorization', 'proxy-authorization', 'cookie', 'set-cookie'];

const MAX_EVENTS = 10_000;
const MAX_TEXT = 500;
const MAX_BODY = 4096;

type Resolved = Required<Omit<NiddyEventOptions, 'redact'>> & { redact: NonNullable<NiddyEventOptions['redact']> };

/** Checks `niddyEvents` and fills in its defaults. Returns null when recording is off. */
export function resolveEventOptions(value: unknown): Resolved | null {
  if (value === false || value === undefined || value === null) return null;
  const fail = (why: string): never => {
    throw new Error(`niddyEvents: ${why}`);
  };
  const options = (value === true ? {} : value) as NiddyEventOptions;
  if (typeof options !== 'object' || Array.isArray(options)) fail('must be false, true, or an object of settings.');
  const known = ['headers', 'bodies', 'hashBodies', 'retainDays', 'redact'];
  for (const key of Object.keys(options)) if (!known.includes(key)) fail(`unknown setting "${key}". niddy knows: ${known.join(', ')}.`);
  const strings = (key: 'headers' | 'bodies') => {
    const list = options[key];
    if (list !== undefined && (!Array.isArray(list) || list.some((v) => typeof v !== 'string'))) fail(`${key} must be a list of strings.`);
  };
  strings('headers');
  strings('bodies');
  const headers = (options.headers ?? DEFAULT_HEADERS).map((h) => h.toLowerCase());
  for (const h of headers) if (REFUSED_HEADERS.includes(h)) fail(`headers: niddy never keeps "${h}", which carries credentials.`);
  if (options.hashBodies !== undefined && typeof options.hashBodies !== 'boolean') fail('hashBodies must be true or false.');
  const retainDays = options.retainDays ?? DEFAULT_RETAIN_DAYS;
  if (typeof retainDays !== 'number' || !(retainDays > 0)) fail(`retainDays must be a number of days above 0, not ${JSON.stringify(options.retainDays)}.`);
  const redact = options.redact ?? {};
  if (typeof redact !== 'object') fail('redact must be an object of functions: url, header, text, body.');
  for (const [key, fn] of Object.entries(redact)) {
    if (!['url', 'header', 'text', 'body'].includes(key)) fail(`redact: unknown hook "${key}". niddy knows: url, header, text, body.`);
    if (typeof fn !== 'function') fail(`redact.${key} must be a function.`);
  }
  for (const glob of options.bodies ?? []) globToRegExp(glob);
  return { headers: [...new Set(headers)].sort(), bodies: [...(options.bodies ?? [])], hashBodies: options.hashBodies ?? true, retainDays, redact };
}

export type EventPolicy = { id: string; rules: number; headers: string[]; bodies: string[]; hashBodies: boolean; hooks: string[] };

/**
 * What a recording kept and how it was redacted. Runs are only comparable under the same policy,
 * so its ID covers the settings and the hooks' code.
 */
export function eventPolicy(options: Resolved): EventPolicy {
  const hooks = Object.keys(options.redact).sort();
  const described = { rules: REDACTION_RULES, headers: options.headers, bodies: options.bodies, hashBodies: options.hashBodies, hooks };
  const code = hooks.map((h) => String(options.redact[h as keyof Resolved['redact']]));
  const id = crypto.createHash('sha256').update(JSON.stringify([described, code])).digest('hex').slice(0, 12);
  return { id, ...described };
}

// niddy's own rules. Each replaces a kind of secret or personal detail with a placeholder. Order
// matters: a whole private key goes first, and providers' tokens go before the card-number rule,
// which would cut a Slack token's digits out of it.
type Rule = [RegExp, string | ((match: string, ...groups: string[]) => string)];

/** Basic credentials are base64 of `user:password`; "Basic plan" isn't. */
const basicCredentials = (match: string, encoded: string) => {
  if (encoded.length % 4 !== 0) return match;
  const decoded = Buffer.from(encoded, 'base64').toString('latin1');
  return decoded.includes(':') && /^[\x20-\x7e]+$/.test(decoded) ? 'Basic <token>' : match;
};

/** A value given for a key that names a secret keeps its quotes and loses its text. */
const SECRET_KEYS = 'password|passwd|secret|client[_-]?secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|token|private[_-]?key';
const secretValue = (_m: string, key: string, double?: string, single?: string) => `${key}${double !== undefined ? '"<secret>"' : single !== undefined ? "'<secret>'" : '<secret>'}`;

const RULES: Rule[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '<private key>'],
  [/\bBasic\s+([A-Za-z0-9+/]{4,}={0,2})(?![A-Za-z0-9+/=])/g, basicCredentials],
  [/\bBearer\s+[^\s"',;]+/gi, 'Bearer <token>'],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, '<jwt>'],
  // Providers' tokens, by their prefixes: AWS access key IDs, Stripe, Slack, GitHub and Google keys.
  [/\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|APKA|AROA|ASCA)[A-Z0-9]{16}\b/g, '<secret>'],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '<secret>'],
  [/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g, '<secret>'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '<secret>'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '<secret>'],
  // password=..., "apiKey": "...", client_secret: ... in any text.
  [new RegExp(`(\\b(?:${SECRET_KEYS})["']?\\s*[:=]\\s*)(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)'|[^\\s,;&"'}\\]]+)`, 'gi'), secretValue],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>'],
  // 13 to 19 digits, maybe split by spaces or dashes: a card number's shape.
  [/\b\d(?:[ -]?\d){12,18}\b/g, '<number>'],
  // A 40-character run with a slash or plus, standing on its own: an AWS secret access key's shape.
  // A URL path's segments follow a slash, so they don't match.
  [/(?<![A-Za-z0-9/+=_-])(?=[A-Za-z0-9/+]*[/+])(?=[A-Za-z0-9/+]*\d)(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=_-])/g, '<secret>'],
];
// Long runs of letters and digits mixing both are keys, tokens or signatures. UUIDs are IDs, kept
// for Explain's normalization to rename.
const LONG_SECRET = /\b[A-Za-z0-9_-]{32,}\b/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `s` through niddy's rules: URLs cut to scheme, host and path, then every secret pattern replaced. Capped in length. */
export function redactText(s: string, max = MAX_TEXT): string {
  let out = withoutUrlSecrets(s);
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement as (m: string, ...g: string[]) => string);
  out = out.replace(LONG_SECRET, (m) => (UUID.test(m) || !/\d/.test(m) || !/[A-Za-z]/.test(m) ? m : '<secret>'));
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/**
 * A URL as niddy keeps it: scheme, host and path, plus the names of its query parameters (never
 * their values), with niddy's rules applied to the path.
 */
export function shapeUrl(raw: string): string {
  if (/^data:/i.test(raw)) return `data:${raw.slice(5).split(/[;,]/)[0] || ''}`;
  if (/^blob:/i.test(raw)) return 'blob:';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return redactText(raw);
  }
  if (url.protocol === 'about:') return `about:${url.pathname}`;
  const names = [...new Set([...url.searchParams.keys()].map((k) => redactText(k, 60)))];
  const query = names.length ? `?${names.join('&')}` : '';
  return `${url.protocol}//${url.host}${redactText(url.pathname, 400)}${query}`;
}

/** An origin, as niddy keeps it. */
function shapeOrigin(raw: string): string {
  try {
    const url = new URL(raw);
    return url.origin === 'null' ? url.protocol : url.origin;
  } catch {
    return '';
  }
}

/** A hash used only to tell whether a value changed. It never leaves memory. */
function fingerprint(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export type ActionTarget = { tag: string; role?: string; testId?: string; id?: string; name?: string; type?: string; text?: string };

export type RecordedEvent =
  | { t: number; kind: 'page'; page: number; opener: number | null }
  | { t: number; kind: 'navigation'; page: number; url: string }
  | { t: number; kind: 'load'; page: number; event: 'domcontentloaded' | 'load' }
  | { t: number; kind: 'request'; page: number | null; id: number; method: string; url: string; resourceType: string; headers: Record<string, string> }
  | {
      t: number;
      kind: 'response';
      page: number | null;
      id: number;
      status: number;
      headers: Record<string, string>;
      /** From the request's start to the last byte, as the browser timed it. */
      durationMs?: number;
      bodyHash?: string;
      bodyBytes?: number;
      body?: string;
    }
  | { t: number; kind: 'requestfailed'; page: number | null; id: number; failure: string }
  | { t: number; kind: 'console'; page: number | null; level: string; text: string }
  | { t: number; kind: 'pageerror'; page: number | null; name: string; message: string; stack: string[] }
  | { t: number; kind: 'action'; page: number; type: string; target: ActionTarget; key?: string; trusted?: false }
  /** A test.step starting or ending. Only steps of niddy's own `test` are seen. */
  | { t: number; kind: 'step'; page: null; title: string; phase: 'begin' | 'end' };

export type StateEntry = {
  /** True if it was there at the start, false if not, null if niddy couldn't look. */
  start: boolean | null;
  end: boolean | null;
  /** Whether the value changed between start and end; null unless it was there at both. */
  changed: boolean | null;
};
export type CookieState = StateEntry & { name: string; domain: string; path: string };
export type StorageState = StateEntry & { area: 'local' | 'session'; origin: string; key: string };

export type EventsFile = {
  schema: number;
  /** The record file this belongs to, in the folder above. */
  record: string;
  testId: string;
  policy: EventPolicy;
  /** In milliseconds since 1970. Every event's `t` counts from here. */
  startedAt: number;
  events: RecordedEvent[];
  /** Events past the cap of 10,000 that weren't kept. */
  dropped: number;
  state: { cookies: CookieState[]; storage: StorageState[] };
  /** What went wrong while recording, such as a redaction hook that threw. */
  errors: string[];
  /** The browser's time zone, locale and UTC offset, from the test's first document. Schema 2. */
  env?: BrowserEnvironment;
};

export type BrowserEnvironment = { browserTimeZone: string | null; browserLocale: string | null; browserUtcOffsetMinutes: number | null };

/** What the page script sends: an action, or the storage it found when its document started. */
type PageMessage =
  | { kind: 'action'; t: number; type: string; target: ActionTarget; key?: string; trusted?: false }
  | { kind: 'storage'; origin: string; local: Record<string, string> | null; session: Record<string, string> | null }
  | { kind: 'env'; timeZone: unknown; locale: unknown; utcOffsetMinutes: unknown };

/**
 * Runs in every document of the context, before its own scripts. It reads storage as the page
 * found it (keys and an in-page hash of each value; the hash never leaves niddy's process), and
 * reports user actions with what was acted on, never what was typed.
 */
function pageScript() {
  if (window !== window.top) return;
  type Send = (message: unknown) => Promise<void>;
  const queue: unknown[] = [];
  const send = (message: unknown) => {
    const binding = (window as unknown as { __niddyEvent?: Send }).__niddyEvent;
    if (!binding) {
      queue.push(message);
      return;
    }
    while (queue.length) void binding(queue.shift());
    void binding(message);
  };
  const hash = (s: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  };
  const read = (area: 'localStorage' | 'sessionStorage') => {
    try {
      const store = window[area];
      const out: Record<string, string> = {};
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!;
        out[key] = hash(store.getItem(key) ?? '');
      }
      return out;
    } catch {
      return null;
    }
  };
  send({ kind: 'storage', origin: location.href, local: read('localStorage'), session: read('sessionStorage') });
  const zone = Intl.DateTimeFormat().resolvedOptions();
  send({ kind: 'env', timeZone: zone.timeZone, locale: navigator.language, utcOffsetMinutes: -new Date().getTimezoneOffset() });
  document.addEventListener('DOMContentLoaded', () => send({ kind: 'flush' }), { once: true });

  const describe = (node: EventTarget | null) => {
    const el = node instanceof Element ? node : null;
    if (!el) return { tag: '' };
    const target = el.closest('button,a,input,select,textarea,label,summary,option,[role],[data-testid]') ?? el;
    const tag = target.tagName.toLowerCase();
    const d: Record<string, string> = { tag };
    const role = target.getAttribute('role');
    if (role) d.role = role;
    const testId = target.getAttribute('data-testid');
    if (testId) d.testId = testId;
    if (target.id) d.id = target.id;
    const name = target.getAttribute('name');
    if (name) d.name = name;
    if (target instanceof HTMLInputElement) d.type = target.type;
    // Only the labels of things people press: never the text of inputs, or of the page at large.
    if (/^(button|a|summary|label|option)$/.test(tag) || /^(button|link|tab|menuitem|option|checkbox|radio|switch)$/.test(role ?? '')) {
      const text = (target.getAttribute('aria-label') || target.textContent || '').trim().replace(/\s+/g, ' ');
      if (text) d.text = text.slice(0, 40);
    }
    return d;
  };
  // Keys that move or submit, never characters: a typed character could be part of a password.
  const namedKeys = /^(Enter|Escape|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End|F\d{1,2})$/;
  let lastInput: EventTarget | null = null;
  const on = (type: string, handle: (e: Event) => Record<string, unknown> | null) =>
    window.addEventListener(
      type,
      (e) => {
        const extra = handle(e);
        if (!extra) return;
        send({ kind: 'action', t: Date.now(), type, target: describe(e.target), ...(e.isTrusted ? {} : { trusted: false }), ...extra });
      },
      { capture: true },
    );
  for (const type of ['click', 'dblclick', 'submit', 'change']) on(type, () => ((lastInput = null), {}));
  // One input action per burst of typing in the same field.
  on('input', (e) => (e.target === lastInput ? null : ((lastInput = e.target), {})));
  on('keydown', (e) => {
    const key = (e as KeyboardEvent).key;
    return namedKeys.test(key) ? ((lastInput = null), { key }) : null;
  });
}

/** Reads a page's storage the way pageScript does, for the end of the test. */
function readStorage() {
  const hash = (s: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  };
  const read = (area: 'localStorage' | 'sessionStorage') => {
    try {
      const store = window[area];
      const out: Record<string, string> = {};
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!;
        out[key] = hash(store.getItem(key) ?? '');
      }
      return out;
    } catch {
      return null;
    }
  };
  return { origin: location.href, local: read('localStorage'), session: read('sessionStorage') };
}

type Snapshot = Map<string, string>;

/** Compares two snapshots of name → value hash. A side that's null couldn't be read. */
function compare(start: Snapshot | null, end: Snapshot | null): { key: string; entry: StateEntry }[] {
  const keys = new Set([...(start?.keys() ?? []), ...(end?.keys() ?? [])]);
  return [...keys].sort().map((key) => {
    const s = start ? start.has(key) : null;
    const e = end ? end.has(key) : null;
    return { key, entry: { start: s, end: e, changed: s && e ? start!.get(key) !== end!.get(key) : null } };
  });
}

/** Records one test's context. Install before the test body, finish after it. */
export class EventRecorder {
  readonly policy: EventPolicy;
  private browserEnv: BrowserEnvironment | null = null;
  private options: Resolved;
  private startedAt: number;
  private events: RecordedEvent[] = [];
  private dropped = 0;
  private errors: string[] = [];
  private pages = new WeakMap<Page, number>();
  private pageCount = 0;
  private requests = new WeakMap<Request, number>();
  /** When each request was sent, as recorded: its response and failure come no earlier. */
  private sentAt = new WeakMap<Request, number>();
  private requestCount = 0;
  private pending = new Set<Promise<void>>();
  private cookiesAtStart: Snapshot | null = null;
  private cookieKeys = new Map<string, { name: string; domain: string; path: string }>();
  /** Storage as each origin's first document found it, by `area origin`. */
  private storageAtStart = new Map<string, Snapshot | null>();
  /** Storage as the pages open at the end found it. */
  private storageAtEnd = new Map<string, Snapshot | null>();
  private responses = new WeakMap<Request, Extract<RecordedEvent, { kind: 'response' }>>();
  private keepBodies: RegExp[];

  constructor(options: Resolved, startedAt: number) {
    this.options = options;
    this.policy = eventPolicy(options);
    this.startedAt = startedAt;
    this.keepBodies = options.bodies.map(globToRegExp);
  }

  private push(event: RecordedEvent) {
    if (this.events.length >= MAX_EVENTS) this.dropped++;
    else this.events.push(event);
  }

  private now() {
    return Date.now() - this.startedAt;
  }

  /**
   * A time the browser gave, in milliseconds since the epoch, from the test's start; now when it
   * gave none. Actions are timed in the page, so network events and console messages are timed in
   * the browser too: when the test process hears of them depends on how busy it is, which on a
   * loaded CI runner can put a response well after a click it came before.
   */
  private at(wall: number) {
    return Number.isFinite(wall) && wall > 0 ? Math.round(wall - this.startedAt) : this.now();
  }

  /**
   * When the browser had a response's headers, or its end for a failed request: as Playwright's
   * trace times them, but never before the request. Playwright takes a request's start from one
   * of the browser's timestamps when it's sent and from another once it's answered, and the two
   * can differ by a millisecond, which would put a fast response before its own request.
   */
  private networkTime(request: Request, part: 'responseStart' | 'responseEnd') {
    const timing = request.timing();
    const t = this.at(timing.startTime > 0 && timing[part] >= 0 ? timing.startTime + timing[part] : NaN);
    return Math.max(t, this.sentAt.get(request) ?? -Infinity);
  }

  /**
   * Runs a project hook on a value, its first argument; with no hook, the value is kept. A hook
   * that throws fails closed: the value is replaced, not kept raw.
   */
  private hook<A extends unknown[], R>(name: string, fn: ((...args: A) => R) | undefined, fallback: R, ...args: A): R {
    if (!fn) return args[0] as R;
    try {
      return fn(...args);
    } catch (e) {
      this.errors.push(`redact.${name} threw: ${redactText((e as Error).message ?? String(e))}`);
      return fallback;
    }
  }

  private text(s: string, source: TextSource): string {
    return redactText(this.hook('text', this.options.redact.text, '<redaction failed>', s, source));
  }

  private url(s: string): string {
    return shapeUrl(this.hook('url', this.options.redact.url, 'about:redaction-failed', s));
  }

  private headers(all: Record<string, string>): Record<string, string> {
    const kept: Record<string, string> = {};
    for (const [rawName, value] of Object.entries(all)) {
      const name = rawName.toLowerCase();
      if (!this.options.headers.includes(name) || REFUSED_HEADERS.includes(name)) continue;
      const out = this.options.redact.header ? this.hook('header', this.options.redact.header, null, name, value) : value;
      if (out !== null) kept[name] = redactText(String(out), 200);
    }
    return kept;
  }

  private pageId(page: Page | null | undefined): number | null {
    if (!page) return null;
    return this.pages.get(page) ?? null;
  }

  private requestPage(request: Request): number | null {
    try {
      return this.pageId(request.frame().page());
    } catch {
      return null; // a service worker's request has no frame
    }
  }

  private track(promise: Promise<void>) {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise));
  }

  private watchPage(page: Page, opener: number | null) {
    if (this.pages.has(page)) return;
    const id = this.pageCount++;
    this.pages.set(page, id);
    this.push({ t: this.now(), kind: 'page', page: id, opener });
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) this.push({ t: this.now(), kind: 'navigation', page: id, url: this.url(frame.url()) });
    });
    page.on('domcontentloaded', () => this.push({ t: this.now(), kind: 'load', page: id, event: 'domcontentloaded' }));
    page.on('load', () => this.push({ t: this.now(), kind: 'load', page: id, event: 'load' }));
  }

  private onPageMessage(page: Page, message: PageMessage | { kind: 'flush' }) {
    const id = this.pageId(page);
    if (id === null || !message || typeof message !== 'object') return;
    if (message.kind === 'action') {
      const target: ActionTarget = { tag: String(message.target?.tag ?? '') };
      for (const key of ['role', 'testId', 'id', 'name', 'type'] as const) {
        const v = message.target?.[key];
        if (typeof v === 'string') target[key] = redactText(v, 80);
      }
      if (typeof message.target?.text === 'string') target.text = this.text(message.target.text, 'action');
      this.push({
        t: message.t - this.startedAt,
        kind: 'action',
        page: id,
        type: String(message.type),
        target,
        ...(typeof message.key === 'string' ? { key: message.key } : {}),
        ...(message.trusted === false ? { trusted: false as const } : {}),
      });
    } else if (message.kind === 'storage') {
      this.noteStorage(message, 'start');
    } else if (message.kind === 'env' && !this.browserEnv) {
      // A time zone or locale is a short IANA or BCP 47 name; anything else isn't kept.
      const name = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_+\-\/]{1,64}$/.test(v) ? v : null);
      this.browserEnv = {
        browserTimeZone: name(message.timeZone),
        browserLocale: name(message.locale),
        browserUtcOffsetMinutes: typeof message.utcOffsetMinutes === 'number' && Number.isInteger(message.utcOffsetMinutes) ? message.utcOffsetMinutes : null,
      };
    }
  }

  /** First sight of an origin's storage is its starting state; at the end, the last read wins. */
  private noteStorage(read: { origin: string; local: Record<string, string> | null; session: Record<string, string> | null }, when: 'start' | 'end') {
    const origin = shapeOrigin(read.origin);
    if (!/^https?:\/\//.test(origin)) return;
    const into = when === 'start' ? this.storageAtStart : this.storageAtEnd;
    for (const area of ['local', 'session'] as const) {
      const key = `${area} ${origin}`;
      if (when === 'start' && into.has(key)) continue;
      const values = read[area];
      into.set(key, values ? new Map(Object.entries(values)) : null);
    }
  }

  private async readCookies(context: BrowserContext): Promise<Snapshot | null> {
    try {
      const cookies = await context.cookies();
      const snap: Snapshot = new Map();
      for (const c of cookies) {
        const key = `${c.domain}\t${c.path}\t${c.name}`;
        this.cookieKeys.set(key, { name: c.name, domain: c.domain, path: c.path });
        snap.set(key, fingerprint(c.value));
      }
      return snap;
    } catch (e) {
      this.errors.push(`cookies: ${redactText((e as Error).message)}`);
      return null;
    }
  }

  async install(context: BrowserContext, firstPage: Page): Promise<void> {
    this.watchPage(firstPage, null);
    context.on('page', (page) => {
      // The opener is known once the page is; it's only for telling popups apart.
      this.watchPage(page, null);
      void page.opener().then((opener) => {
        const own = this.pageId(page);
        const event = this.events.find((e) => e.kind === 'page' && e.page === own);
        if (event && event.kind === 'page') event.opener = this.pageId(opener);
      }, () => {});
    });
    context.on('request', (request) => {
      const id = this.requestCount++;
      this.requests.set(request, id);
      const t = this.at(request.timing().startTime);
      this.sentAt.set(request, t);
      this.push({
        t,
        kind: 'request',
        page: this.requestPage(request),
        id,
        method: request.method(),
        url: this.url(request.url()),
        resourceType: request.resourceType(),
        headers: this.headers(request.headers()),
      });
    });
    context.on('response', (response) => this.onResponse(response));
    context.on('requestfinished', (request) => {
      const event = this.responses.get(request);
      const end = request.timing().responseEnd;
      if (event && end >= 0) event.durationMs = Math.round(end);
    });
    context.on('requestfailed', (request) => {
      const id = this.requests.get(request);
      if (id === undefined) return;
      this.push({ t: this.networkTime(request, 'responseEnd'), kind: 'requestfailed', page: this.requestPage(request), id, failure: redactText(request.failure()?.errorText ?? 'failed', 200) });
    });
    context.on('console', (message: ConsoleMessage) => {
      // ConsoleMessage.timestamp() is newer than the oldest Playwright niddy supports.
      const sent = typeof message.timestamp === 'function' ? message.timestamp() : NaN;
      this.push({ t: this.at(sent), kind: 'console', page: this.pageId(message.page()), level: message.type(), text: this.text(message.text(), 'console') });
    });
    context.on('weberror', (webError: WebError) => {
      const error = webError.error();
      const stack = (error.stack ?? '').split('\n').slice(1, 6).map((line) => this.text(line.trim(), 'error'));
      this.push({ t: this.now(), kind: 'pageerror', page: this.pageId(webError.page()), name: redactText(error.name, 80), message: this.text(error.message, 'error'), stack });
    });
    await Promise.all([
      context.exposeBinding('__niddyEvent', ({ page }, message: PageMessage) => this.onPageMessage(page, message)),
      context.addInitScript(pageScript),
    ]);
    this.cookiesAtStart = await this.readCookies(context);
  }

  private onResponse(response: Response) {
    const request = response.request();
    const id = this.requests.get(request);
    if (id === undefined) return;
    const event: Extract<RecordedEvent, { kind: 'response' }> = {
      t: this.networkTime(request, 'responseStart'),
      kind: 'response',
      page: this.requestPage(request),
      id,
      status: response.status(),
      headers: this.headers(response.headers()),
    };
    this.push(event);
    this.responses.set(request, event);
    const type = request.resourceType();
    const keep = this.keepBodies.some((re) => {
      try {
        return re.test(new URL(request.url()).pathname);
      } catch {
        return false;
      }
    });
    if (!keep && !(this.options.hashBodies && (type === 'fetch' || type === 'xhr'))) return;
    this.track(
      (async () => {
        const body = await response.body();
        event.bodyBytes = body.length;
        if (this.options.hashBodies) event.bodyHash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);
        if (keep) {
          const text = body.subarray(0, MAX_BODY * 4).toString('utf8');
          event.body = redactText(this.hook('body', this.options.redact.body, '<redaction failed>', text, request.url()), MAX_BODY);
        }
      })().catch(() => {
        // Redirects and aborted requests have no body to read.
      }),
    );
  }

  /** Notes a test.step starting or ending. */
  step(title: string, phase: 'begin' | 'end') {
    this.push({ t: this.now(), kind: 'step', page: null, title: this.text(title, 'step'), phase });
  }

  /** Reads the end state and returns the events file. */
  async finish(context: BrowserContext, record: string, testId: string): Promise<EventsFile> {
    // Bodies still arriving get a moment, not the run's time.
    await Promise.race([Promise.all(this.pending), new Promise((resolve) => setTimeout(resolve, 2000))]);
    const cookiesAtEnd = await this.readCookies(context);
    await Promise.all(
      context.pages().map(async (page) => {
        try {
          const read = await Promise.race([page.evaluate(readStorage), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), 2000))]);
          this.noteStorage(read, 'end');
        } catch {
          // A closed or busy page leaves its origins' end state unknown.
        }
      }),
    );

    const cookies: CookieState[] = compare(this.cookiesAtStart, cookiesAtEnd).map(({ key, entry }) => {
      const c = this.cookieKeys.get(key)!;
      return { name: this.text(c.name, 'cookie-name'), domain: c.domain, path: c.path, ...entry };
    });
    const storage: StorageState[] = [];
    for (const area of [...new Set([...this.storageAtStart.keys(), ...this.storageAtEnd.keys()])].sort()) {
      const [kind, origin] = area.split(' ') as ['local' | 'session', string];
      const start = this.storageAtStart.has(area) ? this.storageAtStart.get(area)! : null;
      const end = this.storageAtEnd.has(area) ? this.storageAtEnd.get(area)! : null;
      for (const { key, entry } of compare(start, end)) storage.push({ area: kind, origin, key: this.text(key, 'storage-key'), ...entry });
    }
    return {
      schema: EVENTS_SCHEMA,
      record,
      testId,
      policy: this.policy,
      startedAt: this.startedAt,
      events: [...this.events].sort((a, b) => a.t - b.t),
      dropped: this.dropped,
      state: { cookies, storage },
      errors: this.errors,
      ...(this.browserEnv ? { env: this.browserEnv } : {}),
    };
  }
}
