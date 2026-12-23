// Unit tests for facts and hypotheses, on small made-up runs where the cause is known.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns } from '../src/flake/align.ts';
import { pickSetting, settingsOf } from '../src/flake/explain.ts';
import { describe as describeKey, extractFacts, groupHypotheses } from '../src/flake/facts.ts';
import type { NormalEvent, NormalState } from '../src/flake/normalize.ts';
import { findManifests, type FlakeManifest } from '../src/flake/repro.ts';
import type { FlakeRun } from '../src/flake/runs.ts';

const O = 'http://shop.test';
const ev = (t: number, kind: NormalEvent['kind'], key: string, extra: Partial<NormalEvent> = {}): NormalEvent => ({ t, kind, page: 0, key, ...extra });
const req = (t: number, path: string) => ev(t, 'request', `request GET ${O}${path}`, { resourceType: 'fetch' });
const res = (t: number, path: string, extra: Partial<NormalEvent> = {}) => ev(t, 'response', `response GET ${O}${path}`, { request: `GET ${O}${path}`, resourceType: 'fetch', status: 200, ...extra });
const click = (t: number, target: string) => ev(t, 'action', `click ${target}`, { target });

let n = 0;
const run = (outcome: FlakeRun['outcome'], events: NormalEvent[], more: Partial<FlakeRun> = {}): FlakeRun =>
  ({ execution: 'e1', record: `r${n++}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: Math.max(...events.map((e) => e.t), 0), stress: null, env: {}, policy: 'p', events, state: [] as NormalState[], ...more }) as FlakeRun;

const times = <T>(k: number, make: (i: number) => T) => Array.from({ length: k }, (_, i) => make(i));
const rank = (runs: FlakeRun[]) => {
  const alignment = alignRuns(runs);
  return groupHypotheses(alignment, extractFacts(alignment));
};

describe('facts', () => {
  test('a race: the order of two responses leads, with the counts', () => {
    const runs = [
      ...times(8, (i) => run('passed', [req(1, '/api/picks'), req(2, '/api/picks/saved'), res(10 + i, '/api/picks'), res(40, '/api/picks/saved')])),
      ...times(6, (i) => run('failed', [req(1, '/api/picks'), req(2, '/api/picks/saved'), res(10 + i, '/api/picks/saved'), res(40, '/api/picks')])),
    ];
    const [top] = rank(runs);
    assert.equal(top.lead.kind, 'order');
    assert.equal(top.lead.text, 'response GET /api/picks/saved before response GET /api/picks');
    assert.deepEqual([top.failing, top.passing], [{ with: 6, of: 6 }, { with: 0, of: 8 }]);
    assert.equal(top.effect, 1);
  });

  test('a click before the data it needs: the order of the click and the response', () => {
    const runs = [
      ...times(5, () => run('passed', [req(1, '/api/member'), res(20, '/api/member'), click(50, 'button "Reserve"')])),
      ...times(5, () => run('failed', [req(1, '/api/member'), click(15, 'button "Reserve"'), res(60, '/api/member')])),
    ];
    assert.equal(rank(runs)[0].lead.text, 'click button "Reserve" before response GET /api/member');
  });

  test('a late response before a click: the order leads its own timing, which is about the same response', () => {
    // The member answer is slow in failing runs, so the click beats it. Its timing fact starts at
    // the request, before the click, but both facts are about one late response.
    const runs = [
      ...times(6, (i) => run('passed', [req(1, '/api/member'), res(10 + i * 5, '/api/member', { durationMs: 9 + i * 5 }), click(50, 'button "Reserve"')])),
      ...times(5, (i) => run('failed', [req(1, '/api/member'), click(50, 'button "Reserve"'), res(70 + i * 5, '/api/member', { durationMs: 69 + i * 5 })])),
    ];
    const [top] = rank(runs);
    assert.ok(top.facts.some((f) => f.text === 'GET /api/member slower than in passing runs'), top.facts.map((f) => f.text).join(' | '));
    assert.equal(top.lead.text, 'click button "Reserve" before response GET /api/member');
  });

  test('a slow response: slower than every passing run, or not back when the run ended', () => {
    const passing = times(6, (i) => run('passed', [req(1, '/api/stock'), res(300 + i * 10, '/api/stock', { durationMs: 300 + i * 10 })]));
    const slow = times(2, () => run('failed', [req(1, '/api/stock'), res(1400, '/api/stock', { durationMs: 1400 })]));
    // No response: the test gave up at 1,000 ms, having waited longer than any passing run.
    const unanswered = times(3, () => run('failed', [req(1, '/api/stock')], { durationMs: 1000 }));
    const [top] = rank([...passing, ...slow, ...unanswered]);
    assert.equal(top.lead.kind, 'timing');
    assert.equal(top.lead.text, 'GET /api/stock slower than in passing runs');
    assert.deepEqual(top.failing, { with: 5, of: 5 });
  });

  test('a click that landed somewhere else: the target, not the order of events only one side has', () => {
    const runs = [
      ...times(5, () => run('passed', [click(5, 'button "Filters"'), click(50, 'button "Apply"')])),
      ...times(4, () => run('failed', [click(5, 'button "Filters"'), click(50, 'div [testid=backdrop]')])),
    ];
    const hypotheses = rank(runs);
    assert.equal(hypotheses[0].lead.text, 'the 2nd click landed on div [testid=backdrop]');
    for (const h of hypotheses) for (const f of h.facts) assert.ok(!(f.kind === 'order' && f.text.includes('backdrop')), f.text);
  });

  test('past the end: what failing runs saw while waiting out the assertion says nothing', () => {
    // Every run loads the page and prefetches /faq; a passing run ends as soon as its assertion
    // passes, often before the second prefetch is back, while a failing run waits out the timeout
    // and always gets it. Passing runs that ended first are no evidence it didn't happen.
    const page = [req(1, '/api/page'), res(20, '/api/page'), req(30, '/faq')];
    const runs = [
      ...times(4, () => run('passed', [...page, res(40, '/faq', { bodyHash: '1111111111111111' }), req(45, '/faq'), res(50, '/faq', { bodyHash: '2222222222222222' })])),
      ...times(6, () => run('passed', [...page, res(40, '/faq', { bodyHash: '1111111111111111' }), req(45, '/faq')])),
      ...times(8, () => run('failed', [...page, res(40, '/faq', { bodyHash: '1111111111111111' }), req(45, '/faq'), res(50, '/faq', { bodyHash: '2222222222222222' })], { durationMs: 1000 })),
    ];
    const facts = groupHypotheses(alignRuns(runs), extractFacts(alignRuns(runs))).flatMap((h) => h.facts);
    assert.deepEqual(facts.filter((f) => f.about?.some((a) => a.includes('response GET http://shop.test/faq #2'))).map((f) => f.text), []);
  });

  test('not past the end: a response only failing runs got, where passing runs went on past it', () => {
    const runs = [
      ...times(6, () => run('passed', [req(1, '/api/page'), res(20, '/api/page'), req(30, '/api/cart'), res(40, '/api/cart')])),
      ...times(6, () => run('failed', [req(1, '/api/page'), res(20, '/api/page'), req(22, '/api/page'), res(25, '/api/page'), req(30, '/api/cart'), res(40, '/api/cart')], { durationMs: 1000 })),
    ];
    const [top] = rank(runs);
    assert.deepEqual([top.failing, top.passing], [{ with: 6, of: 6 }, { with: 0, of: 6 }]);
    assert.ok(top.facts.some((f) => f.about?.some((a) => a.includes('/api/page #2'))), top.facts.map((f) => f.text).join(' | '));
  });

  test("what a click did doesn't lead over the click: the reserve answer, not why it said no", () => {
    // The click sends POST /api/reserve, which says no unless /api/member answered first. One
    // passing run clicked a moment early but its request still came after the answer, so the
    // click-before-answer fact is in one passing run the "not reserved" body isn't.
    const post = (t: number, ok: boolean) => [ev(t, 'request', `request POST ${O}/api/reserve`, { resourceType: 'fetch' }), ev(t + 5, 'response', `response POST ${O}/api/reserve`, { request: `POST ${O}/api/reserve`, resourceType: 'fetch', status: 200, bodyHash: ok ? 'aaaaaaaaaaaaaaaa' : 'bbbbbbbbbbbbbbbb' })];
    const runs = [
      ...times(9, (i) => run('passed', [req(1, '/api/member'), res(30 + i, '/api/member'), click(50, 'button "Reserve"'), ...post(52, true)])),
      run('passed', [req(1, '/api/member'), click(50, 'button "Reserve"'), res(51, '/api/member'), ...post(58, true)]),
      ...times(6, (i) => run('failed', [req(1, '/api/member'), click(50, 'button "Reserve"'), ...post(52, false), res(70 + i, '/api/member')])),
    ];
    const hypotheses = rank(runs);
    const [top] = hypotheses;
    // The "not reserved" answer separates the runs perfectly, but it's what the click did.
    const answer = hypotheses.flatMap((h) => h.facts).find((f) => f.text === 'response POST /api/reserve had body bbbbbbbb');
    assert.equal(answer?.outcome, true);
    assert.equal(top.lead.text, 'click button "Reserve" before response GET /api/member');
    assert.deepEqual([top.failing, top.passing], [{ with: 6, of: 6 }, { with: 1, of: 10 }]);
  });

  test('leftover state: a response body only failing runs got, and the test that ran before', () => {
    const runs = [
      ...times(5, () => run('passed', [req(1, '/api/drafts'), res(9, '/api/drafts', { bodyHash: '0000000011112222' })])),
      ...times(4, () => run('failed', [req(1, '/api/drafts'), res(9, '/api/drafts', { bodyHash: 'aaaaaaaa11112222' })], { earlierTestsInWorker: ['saves-a-draft'] })),
    ];
    const hypotheses = rank(runs);
    assert.equal(hypotheses.length, 1, hypotheses.map((h) => h.lead.text).join(' | '));
    // Linked facts, true of exactly the same runs, are one hypothesis.
    assert.deepEqual(hypotheses[0].facts.map((f) => f.text).sort(), ['ran after test saves-a-draft in the same worker', 'response GET /api/drafts had body aaaaaaaa'].sort());
    assert.equal(hypotheses[0].lead.text, 'response GET /api/drafts had body aaaaaaaa');
  });

  test('linked facts: the earliest leads, not the higher-weighted kind that came after it', () => {
    // Failing runs get a leftover draft at 40 ms, then wait out the assertion, so a later
    // prefetch is a little slower in every one of them. Both facts are true of exactly the same
    // runs; the prefetch's timing is what the failure did, not what caused it.
    const runs = [
      ...times(6, () => run('passed', [req(1, '/api/drafts'), res(40, '/api/drafts', { bodyHash: '0000000011112222' }), req(60, '/contact?_rsc'), res(63, '/contact?_rsc', { durationMs: 3 })])),
      ...times(5, () => run('failed', [req(1, '/api/drafts'), res(40, '/api/drafts', { bodyHash: 'aaaaaaaa11112222' }), req(60, '/contact?_rsc'), res(66, '/contact?_rsc', { durationMs: 6 })], { durationMs: 1000 })),
    ];
    const [top] = rank(runs);
    assert.deepEqual(top.facts.map((f) => f.text).sort(), ['GET /contact?_rsc slower than in passing runs', 'response GET /api/drafts had body aaaaaaaa'].sort());
    assert.equal(top.lead.text, 'response GET /api/drafts had body aaaaaaaa');
  });

  test('in a group, an earlier fact that separates the runs worse does not lead a later one that separates them perfectly', () => {
    // The member answer is late in every failing run, so the click beats it. A prefetch answer at
    // 30 ms beats it in every failing run too, but also in 1 of 10 passing runs where the member
    // answer was a little slow: the two facts group (20 of 21 runs alike), and the earlier one,
    // true of a passing run, mustn't speak for the group.
    const runs = [
      ...times(9, () => run('passed', [req(1, '/api/member'), req(2, '/gift-cards?_rsc'), res(20, '/api/member'), res(30, '/gift-cards?_rsc'), click(50, 'button "Reserve"')])),
      run('passed', [req(1, '/api/member'), req(2, '/gift-cards?_rsc'), res(30, '/gift-cards?_rsc'), res(40, '/api/member'), click(50, 'button "Reserve"')]),
      ...times(10, () => run('failed', [req(1, '/api/member'), req(2, '/gift-cards?_rsc'), res(30, '/gift-cards?_rsc'), click(50, 'button "Reserve"'), res(70, '/api/member')])),
    ];
    const [top] = rank(runs);
    assert.ok(top.facts.some((f) => f.text === 'response GET /gift-cards?_rsc before response GET /api/member'), top.facts.map((f) => f.text).join(' | '));
    assert.equal(top.lead.text, 'click button "Reserve" before response GET /api/member');
    assert.deepEqual([top.failing, top.passing, top.effect], [{ with: 10, of: 10 }, { with: 0, of: 10 }, 1]);
  });

  test("a later fact that separates the runs less well can't rank above an earlier one, whatever its kind", () => {
    // Every failing run gets the leftover draft at 40 ms; 17 of 20 also get a slightly slow
    // prefetch at 60 ms. Timing weighs more than a value, but the prefetch is later and true of
    // fewer failing runs, so it can't be what explains them.
    const runs = [
      ...times(10, () => run('passed', [req(1, '/api/drafts'), res(40, '/api/drafts', { bodyHash: '0000000011112222' }), req(60, '/cart?_rsc'), res(63, '/cart?_rsc', { durationMs: 3 })])),
      ...times(20, (i) => run('failed', [req(1, '/api/drafts'), res(40, '/api/drafts', { bodyHash: 'aaaaaaaa11112222' }), req(60, '/cart?_rsc'), res(i < 17 ? 66 : 62, '/cart?_rsc', { durationMs: i < 17 ? 6 : 2 })], { durationMs: 1000 })),
    ];
    const hypotheses = rank(runs);
    const score = (text: string) => hypotheses.find((h) => h.lead.text === text)?.score ?? NaN;
    assert.ok(score('GET /cart?_rsc slower than in passing runs') > score('response GET /api/drafts had body aaaaaaaa'), 'the prefetch outscores the body on kind weight alone');
    assert.equal(hypotheses[0].lead.text, 'response GET /api/drafts had body aaaaaaaa');
  });

  test("an event a failing run never got to isn't counted missing; one it should have had is", () => {
    const runs = [
      ...times(4, () => run('passed', [req(1, '/api/a'), res(5, '/api/a'), ev(80, 'console', 'console.log done')])),
      run('failed', [req(1, '/api/a'), res(5, '/api/a')], { durationMs: 30 }),
      run('failed', [req(1, '/api/a'), res(5, '/api/a')], { durationMs: 200 }),
    ];
    const absent = extractFacts(alignRuns(runs)).find((f) => f.text === 'no console.log done')!;
    assert.deepEqual([...absent.runs], [5]);
  });

  test('describes events without their origin', () => {
    assert.equal(describeKey(`response GET ${O}/api/x?y`), 'response GET /api/x?y');
  });
});

describe('settings', () => {
  const manifest = (executions: FlakeManifest['executions']): FlakeManifest => ({ schema: 1, test: { id: 't1', file: 'a.spec.ts', titlePath: ['checkout', 'pays'], project: '' }, executions });
  const e = (stress: { cpu?: number } | null, passed: number, failed: number, scope?: 'file') => ({ run: 'r', stress, startedAt: 0, passed, failed, ...(scope ? { scope } : {}) });

  test('compares the setting with the most runs on its smaller side, unless one is asked for', () => {
    const settings = settingsOf(manifest([e(null, 90, 0), e(null, 16, 14, 'file'), e({ cpu: 4 }, 3, 3)]).executions);
    assert.deepEqual(settings.map((s) => [s.key, s.passed, s.failed]), [['none', 90, 0], ['none-whole-file', 16, 14], ['cpu4', 3, 3]]);
    assert.equal(pickSetting(settings), 'none-whole-file');
    assert.equal(pickSetting(settings, 'cpu4'), 'cpu4');
    assert.equal(pickSetting(settings, 'cpu8'), null);
  });

  test('finds a manifest by ID, title, or part of a title', () => {
    const all = [manifest([]), { ...manifest([]), test: { id: 't2', file: 'b.spec.ts', titlePath: ['cart', 'adds'], project: '' } }];
    assert.equal(findManifests(all, 't2')[0].test.id, 't2');
    assert.equal(findManifests(all, 'pays')[0].test.id, 't1');
    assert.equal(findManifests(all, 'checkout › pays')[0].test.id, 't1');
    assert.equal(findManifests(all, 'nothing').length, 0);
  });
});
