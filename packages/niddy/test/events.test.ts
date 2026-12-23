// Unit tests for event recording: its settings, niddy's redaction rules, and what the recorder
// keeps from a context. A fake context stands in for Playwright's; the coverage lab's events
// suite runs the recorder in a real browser.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { BrowserContext, Page } from '@playwright/test';
import { EventRecorder, eventPolicy, redactText, resolveEventOptions, shapeUrl, type EventsFile } from '../src/events.ts';

describe('resolveEventOptions', () => {
  test('is off unless turned on', () => {
    assert.equal(resolveEventOptions(false), null);
    assert.equal(resolveEventOptions(undefined), null);
  });

  test('true means the defaults', () => {
    const options = resolveEventOptions(true)!;
    assert.deepEqual(options.headers, ['cache-control', 'content-length', 'content-type']);
    assert.deepEqual(options.bodies, []);
    assert.equal(options.hashBodies, true);
    assert.equal(options.retainDays, 14);
  });

  test('refuses headers that carry credentials, in any case', () => {
    for (const header of ['Authorization', 'cookie', 'Set-Cookie', 'proxy-authorization']) {
      assert.throws(() => resolveEventOptions({ headers: ['content-type', header] }), /never keeps/);
    }
  });

  test('names unknown settings and hooks, and bad values', () => {
    assert.throws(() => resolveEventOptions({ header: ['x'] }), /unknown setting "header"/);
    assert.throws(() => resolveEventOptions({ redact: { cookie: () => '' } }), /unknown hook "cookie"/);
    assert.throws(() => resolveEventOptions({ redact: { text: 'x' } }), /redact.text must be a function/);
    assert.throws(() => resolveEventOptions({ retainDays: 0 }), /retainDays/);
    assert.throws(() => resolveEventOptions({ bodies: '/api/**' }), /bodies must be a list/);
  });
});

describe('eventPolicy', () => {
  test('is the same for the same settings, and changes with a header or a hook', () => {
    const a = eventPolicy(resolveEventOptions({ headers: ['Content-Type'] })!);
    assert.equal(a.id, eventPolicy(resolveEventOptions({ headers: ['content-type'] })!).id);
    assert.notEqual(a.id, eventPolicy(resolveEventOptions({ headers: ['content-type', 'etag'] })!).id);
    const hooked = eventPolicy(resolveEventOptions({ headers: ['content-type'], redact: { text: (s: string) => s } })!);
    assert.notEqual(a.id, hooked.id);
    assert.deepEqual(hooked.hooks, ['text']);
  });
});

describe('redactText', () => {
  test('replaces emails, bearer tokens, JWTs, long secrets and card numbers', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    assert.equal(
      redactText(`user jane.doe+test@example.co.uk sent Bearer abc.def-123 and ${jwt} with key sk_live_51H8f2kL9xQ3vP0aB7cD4eF6gH8iJ0kLm, card 4242 4242 4242 4242`),
      'user <email> sent Bearer <token> and <jwt> with key <secret>, card <number>',
    );
  });

  // Made-up credentials in each provider's shape. They're joined at runtime so no literal token
  // sits in the source for a secret scanner to flag.
  const j = (...parts: string[]) => parts.join('');
  const credentials: [string, string, string][] = [
    ['GitHub token', `token ${j('gh', 'p_', 'aB3dEfGhIjKlMnOpQrStUvWxYz0123456789')}`, 'token <secret>'],
    ['GitHub fine-grained token', j('github', '_pat_', '11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWX'), '<secret>'],
    ['AWS access key ID', `key ${j('AK', 'IA', 'IOSFODNN7EXAMPLE')}`, 'key <secret>'],
    ['AWS temporary access key ID', `key ${j('AS', 'IA', 'Y34FZKBOKMUTVV7A')}`, 'key <secret>'],
    ['AWS secret access key', `secret ${j('wJalrXUtnFEMI/K7MDENG/', 'bPxRfiCYEXAMPLEKEY')}`, 'secret <secret>'],
    ['Stripe secret key', `using ${j('sk', '_live_', '51H8abcDEFghiJKLmnoPQR')}`, 'using <secret>'],
    ['Stripe restricted key', j('rk', '_test_', '4eC39HqLyjWDarjtT1zdp7dc'), '<secret>'],
    ['Slack bot token', j('xo', 'xb-', '123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx'), '<secret>'],
    ['Slack user token', `slack ${j('xo', 'xp-', '1234-5678-9012-abcdef')}`, 'slack <secret>'],
    ['Google API key', j('AI', 'za', 'SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q'), '<secret>'],
    ['Basic credentials', `Authorization: Basic ${Buffer.from('user:password').toString('base64')}`, 'Authorization: Basic <token>'],
    ['Bearer token', 'Authorization: Bearer abc.def', 'Authorization: Bearer <token>'],
    ['password in JSON', '{"password":"hunter2!Secret"}', '{"password":"<secret>"}'],
    ['password in a query-like pair', 'login with password=hunter2 failed', 'login with password=<secret> failed'],
    ['API key in config', "apiKey: 'abc123'", "apiKey: '<secret>'"],
    ['client secret', 'client_secret=s3cr3t&grant=x', 'client_secret=<secret>&grant=x'],
    ['private key', '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----', '<private key>'],
    ['JWT', j('eyJhbGciOiJIUzI1NiJ9', '.eyJzdWIiOiIxIn0', '.dozjgNryP4J3jVmNHl0w5N'), '<jwt>'],
    ['email', 'contact jane.doe@example.com', 'contact <email>'],
    ['card number', 'card 4242 4242 4242 4242', 'card <number>'],
  ];
  test(`redacts each of ${credentials.length} credential formats`, () => {
    const kept = credentials.filter(([, raw, want]) => redactText(raw) !== want).map(([name, raw]) => `${name}: ${redactText(raw)}`);
    assert.deepEqual(kept, []);
  });

  test('leaves ordinary text, paths and IDs as they are', () => {
    const ordinary = [
      '/api/products/12345/reviews',
      '/_next/static/chunks/0dggv1373-leo.js',
      '/assets/events-C0kxgIGu.js',
      'https://shop.test/api/stock/reels',
      '2026-12-22T21:43:11.000Z',
      'price $189.00, 3 items',
      'Basic information about the plan',
      'Basic plan selected',
      'token expired, signing in again',
      'password must be at least 10 characters',
      'the secret_santa flag is on',
      'session 3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      'Skipping sk_ prefix check',
    ];
    assert.deepEqual(ordinary.filter((s) => redactText(s) !== s).map((s) => `${s} -> ${redactText(s)}`), []);
  });

  test('cuts URLs to scheme, host and path', () => {
    assert.equal(redactText('GET https://user:pw@api.example.com/v1/items?token=abc#x failed'), 'GET https://api.example.com/v1/items failed');
  });

  test('keeps UUIDs, ordinary words and short numbers, for normalization to handle', () => {
    const s = 'order 3f2b8c1e-9d4a-4b7e-8f6a-2c1d0e9b8a7f has 3 items, total 1299, see internationalization_and_localization_settings';
    assert.equal(redactText(s), s);
  });

  test('caps the length', () => {
    assert.equal(redactText('a '.repeat(400)).length, 501);
  });
});

describe('shapeUrl', () => {
  test('keeps query names, never their values, and drops fragments and credentials', () => {
    assert.equal(shapeUrl('https://u:p@shop.test:8080/api/cart?session=s3cr3t&page=2&page=3#top'), 'https://shop.test:8080/api/cart?session&page');
  });

  test('redacts the path too', () => {
    assert.equal(shapeUrl('https://shop.test/users/jane@example.com/orders'), 'https://shop.test/users/<email>/orders');
  });

  test('keeps only the type of a data URL, and nothing of a blob', () => {
    assert.equal(shapeUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png');
    assert.equal(shapeUrl('blob:https://shop.test/5c1e'), 'blob:');
    assert.equal(shapeUrl('about:blank'), 'about:blank');
  });
});

// A stand-in for the parts of Playwright the recorder uses.
class FakePage extends EventEmitter {
  storage = { origin: 'http://shop.test/cart', local: {} as Record<string, string> | null, session: {} as Record<string, string> | null };
  private frame = { url: () => 'http://shop.test/' };
  mainFrame() {
    return this.frame;
  }
  opener() {
    return Promise.resolve(null);
  }
  evaluate() {
    return Promise.resolve(this.storage);
  }
}

class FakeContext extends EventEmitter {
  cookieJar: { name: string; value: string; domain: string; path: string }[] = [];
  binding?: (source: { page: FakePage }, message: unknown) => void;
  page = new FakePage();
  exposeBinding(_name: string, fn: (source: { page: FakePage }, message: unknown) => void) {
    this.binding = fn;
    return Promise.resolve();
  }
  addInitScript() {
    return Promise.resolve();
  }
  cookies() {
    return Promise.resolve(this.cookieJar.map((c) => ({ ...c })));
  }
  pages() {
    return [this.page];
  }
}

function fakeRequest(page: FakePage, url: string, headers: Record<string, string>, resourceType = 'fetch') {
  return {
    method: () => 'GET',
    url: () => url,
    resourceType: () => resourceType,
    headers: () => headers,
    frame: () => ({ page: () => page }),
    timing: () => ({ responseEnd: 41.6 }),
    failure: () => null,
  };
}

async function record(options: unknown, act: (context: FakeContext) => void | Promise<void>): Promise<{ file: EventsFile; json: string }> {
  const context = new FakeContext();
  const recorder = new EventRecorder(resolveEventOptions(options)!, Date.now());
  await recorder.install(context as unknown as BrowserContext, context.page as unknown as Page);
  await act(context);
  const file = await recorder.finish(context as unknown as BrowserContext, 'r.json', 't1');
  return { file, json: JSON.stringify(file) };
}

describe('EventRecorder', () => {
  test('keeps allowlisted headers only, never credentials, and hashes fetch bodies', async () => {
    const { file, json } = await record({ headers: ['content-type', 'x-request-id'] }, (context) => {
      const request = fakeRequest(context.page, 'http://shop.test/api/session?token=abc123', {
        authorization: 'Bearer very-secret',
        cookie: 'sid=very-secret',
        'content-type': 'application/json',
        'x-request-id': 'req-7',
      });
      context.emit('request', request);
      context.emit('response', {
        request: () => request,
        status: () => 200,
        headers: () => ({ 'set-cookie': 'sid=very-secret', 'content-type': 'application/json' }),
        body: () => Promise.resolve(Buffer.from('{"user":"very-secret"}')),
      });
      context.emit('requestfinished', request);
    });
    assert.ok(!json.includes('very-secret'), json);
    assert.ok(!json.includes('abc123'), json);
    const req = file.events.find((e) => e.kind === 'request')!;
    assert.deepEqual(req, { t: req.t, kind: 'request', page: 0, id: 0, method: 'GET', url: 'http://shop.test/api/session?token', resourceType: 'fetch', headers: { 'content-type': 'application/json', 'x-request-id': 'req-7' } });
    const res = file.events.find((e) => e.kind === 'response')!;
    assert.ok(res.kind === 'response');
    assert.deepEqual(res.headers, { 'content-type': 'application/json' });
    assert.equal(res.durationMs, 42);
    assert.match(res.bodyHash!, /^[0-9a-f]{16}$/);
    assert.equal(res.body, undefined);
  });

  test('keeps a body the settings name, through the hook and niddy\'s rules', async () => {
    const { file } = await record({ bodies: ['/api/flags'], redact: { body: (b: string) => b.replace('beta-7', '<cohort>') } }, (context) => {
      const request = fakeRequest(context.page, 'http://shop.test/api/flags', {});
      context.emit('request', request);
      context.emit('response', { request: () => request, status: () => 200, headers: () => ({}), body: () => Promise.resolve(Buffer.from('{"cohort":"beta-7","owner":"ops@example.com"}')) });
    });
    const res = file.events.find((e) => e.kind === 'response');
    assert.ok(res?.kind === 'response');
    assert.equal(res.body, '{"cohort":"<cohort>","owner":"<email>"}');
  });

  test('never writes cookie or storage values, only names and whether they changed', async () => {
    const { file, json } = await record(true, async (context) => {
      context.cookieJar = [
        { name: 'sid', value: 'cookie-value-1', domain: 'shop.test', path: '/' },
        { name: 'theme', value: 'dark', domain: 'shop.test', path: '/' },
      ];
      // The page script's report of storage as the document found it.
      context.binding!({ page: context.page }, { kind: 'storage', origin: 'http://shop.test/', local: { cart: 'h1', seen: 'h2' }, session: null });
    });
    // The jar was empty when recording started.
    assert.deepEqual(file.state.cookies, [
      { name: 'sid', domain: 'shop.test', path: '/', start: false, end: true, changed: null },
      { name: 'theme', domain: 'shop.test', path: '/', start: false, end: true, changed: null },
    ]);
    assert.ok(!json.includes('cookie-value-1') && !json.includes('dark'), json);
    assert.ok(!json.includes('h1') && !json.includes('h2'), 'storage hashes stay in memory');
    // The fake page's storage at the end: an empty local store, session unreadable.
    assert.deepEqual(file.state.storage, [
      { area: 'local', origin: 'http://shop.test', key: 'cart', start: true, end: false, changed: null },
      { area: 'local', origin: 'http://shop.test', key: 'seen', start: true, end: false, changed: null },
    ]);
  });

  test('tells a changed value from an unchanged one', async () => {
    const context = new FakeContext();
    context.cookieJar = [
      { name: 'sid', value: 'one', domain: 'shop.test', path: '/' },
      { name: 'theme', value: 'dark', domain: 'shop.test', path: '/' },
    ];
    const recorder = new EventRecorder(resolveEventOptions(true)!, Date.now());
    await recorder.install(context as unknown as BrowserContext, context.page as unknown as Page);
    context.binding!({ page: context.page }, { kind: 'storage', origin: 'http://shop.test/', local: { cart: 'h1', seen: 'h2' }, session: {} });
    context.cookieJar[0].value = 'two';
    context.page.storage = { origin: 'http://shop.test/cart', local: { cart: 'h9', seen: 'h2', added: 'h3' }, session: {} };
    const file = await recorder.finish(context as unknown as BrowserContext, 'r.json', 't1');
    assert.deepEqual(
      file.state.cookies.map((c) => [c.name, c.changed]),
      [['sid', true], ['theme', false]],
    );
    assert.deepEqual(
      file.state.storage.map((s) => [s.key, s.start, s.end, s.changed]),
      [['added', false, true, null], ['cart', true, true, true], ['seen', true, true, false]],
    );
  });

  test('redacts console text and page errors, and a hook that throws fails closed', async () => {
    const { file } = await record({ redact: { text: (s: string, source: string) => { if (source === 'error') throw new Error('hook broke for jane@example.com'); return s.replace('ACCT-991', '<account>'); } } }, (context) => {
      context.emit('console', { page: () => context.page, type: () => 'log', text: () => 'loaded ACCT-991 for jane@example.com via https://api.test/x?key=k' });
      context.emit('weberror', { page: () => context.page, error: () => ({ name: 'TypeError', message: 'secret detail', stack: 'TypeError: secret detail\n    at render (https://shop.test/assets/app.js?v=9:1:200)' }) });
    });
    const consoleEvent = file.events.find((e) => e.kind === 'console');
    assert.ok(consoleEvent?.kind === 'console');
    assert.equal(consoleEvent.text, 'loaded <account> for <email> via https://api.test/x');
    const error = file.events.find((e) => e.kind === 'pageerror');
    assert.ok(error?.kind === 'pageerror');
    assert.equal(error.message, '<redaction failed>');
    assert.deepEqual(error.stack, ['<redaction failed>']);
    assert.deepEqual(file.errors, ['redact.text threw: hook broke for <email>', 'redact.text threw: hook broke for <email>']);
  });

  test("keeps an action's target, never a typed value, and times it from the test's start", async () => {
    const startedAt = Date.now();
    const context = new FakeContext();
    const recorder = new EventRecorder(resolveEventOptions(true)!, startedAt);
    await recorder.install(context as unknown as BrowserContext, context.page as unknown as Page);
    context.binding!({ page: context.page }, { kind: 'action', t: startedAt + 250, type: 'click', target: { tag: 'button', testId: 'checkout', text: 'Pay jane@example.com' } });
    context.binding!({ page: context.page }, { kind: 'action', t: startedAt + 300, type: 'keydown', target: { tag: 'input', type: 'password', value: 'hunter2' }, key: 'Enter' });
    const file = await recorder.finish(context as unknown as BrowserContext, 'r.json', 't1');
    const actions = file.events.filter((e) => e.kind === 'action');
    assert.deepEqual(actions, [
      { t: 250, kind: 'action', page: 0, type: 'click', target: { tag: 'button', testId: 'checkout', text: 'Pay <email>' } },
      { t: 300, kind: 'action', page: 0, type: 'keydown', target: { tag: 'input', type: 'password' }, key: 'Enter' },
    ]);
    assert.equal(file.policy.id, recorder.policy.id);
  });

  test('times network events by the browser, like actions, not by when the test process hears of them', async () => {
    // The browser had the response at +100 ms and the click came at +150 ms, but a busy test
    // process hears of the response only after the click: the order must stay the browser's.
    const startedAt = Date.now() - 1000;
    const context = new FakeContext();
    const recorder = new EventRecorder(resolveEventOptions(true)!, startedAt);
    await recorder.install(context as unknown as BrowserContext, context.page as unknown as Page);
    const request = { ...fakeRequest(context.page, 'http://shop.test/api/member', {}), timing: () => ({ startTime: startedAt + 40, responseStart: 60, responseEnd: 65 }) };
    context.emit('request', request);
    context.binding!({ page: context.page }, { kind: 'action', t: startedAt + 150, type: 'click', target: { tag: 'button', name: 'Reserve' } });
    context.emit('response', { request: () => request, status: () => 200, headers: () => ({}), body: () => Promise.resolve(Buffer.from('{}')) });
    // A request with no timing (one served from cache) falls back to when the test heard of it.
    const cached = fakeRequest(context.page, 'http://shop.test/api/cached', {});
    context.emit('request', cached);
    const file = await recorder.finish(context as unknown as BrowserContext, 'r.json', 't1');
    assert.deepEqual(
      file.events.filter((e) => e.kind !== 'page').map((e) => [e.kind, e.t]).slice(0, 3),
      [['request', 40], ['response', 100], ['action', 150]],
    );
    const fallback = file.events.filter((e) => e.kind === 'request')[1];
    assert.ok(fallback.t >= 1000, `${fallback.t}`);
  });

  test("never puts a response before its own request, when Playwright's two start times disagree", async () => {
    const startedAt = Date.now() - 1000;
    const context = new FakeContext();
    const recorder = new EventRecorder(resolveEventOptions(true)!, startedAt);
    await recorder.install(context as unknown as BrowserContext, context.page as unknown as Page);
    // Sent at +41 ms, answered (by the answered request's own start time) at +40.4 ms.
    let timing = { startTime: startedAt + 40.6, responseStart: -1, responseEnd: -1 };
    const request = { ...fakeRequest(context.page, 'http://shop.test/api/drafts', {}), timing: () => timing };
    context.emit('request', request);
    timing = { startTime: startedAt + 39.9, responseStart: 0.5, responseEnd: 0.8 };
    context.emit('response', { request: () => request, status: () => 200, headers: () => ({}), body: () => Promise.resolve(Buffer.from('[]')) });
    const file = await recorder.finish(context as unknown as BrowserContext, 'r.json', 't1');
    assert.deepEqual(
      file.events.filter((e) => e.kind === 'request' || e.kind === 'response').map((e) => [e.kind, e.t]),
      [['request', 41], ['response', 41]],
    );
  });
});
