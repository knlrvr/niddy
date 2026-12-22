// Unit tests for Explain's reports (src/flake/report.ts): wording, signatures, clusters and the side-by-side page.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRuns } from '../src/flake/align.ts';
import type { Explanation } from '../src/flake/explain.ts';
import { extractFacts, groupHypotheses } from '../src/flake/facts.ts';
import type { NormalEvent, NormalState } from '../src/flake/normalize.ts';
import { clusterTests, explanationHtml, headline, pickPair, signature } from '../src/flake/report.ts';
import type { FlakeRun } from '../src/flake/runs.ts';
import { assess } from '../src/flake/stats.ts';

const O = 'http://shop.test';
const ev = (t: number, kind: NormalEvent['kind'], key: string, extra: Partial<NormalEvent> = {}): NormalEvent => ({ t, kind, page: 0, key, ...extra });
const req = (t: number, path: string) => ev(t, 'request', `request GET ${O}${path}`, { resourceType: 'fetch' });
const res = (t: number, path: string) => ev(t, 'response', `response GET ${O}${path}`, { request: `GET ${O}${path}`, resourceType: 'fetch', status: 200 });
const script = (t: number) => ev(t, 'request', `request GET ${O}/app.js`, { resourceType: 'script' });
const click = (t: number) => ev(t, 'action', 'click button "Reserve <now>"', { target: 'button "Reserve <now>"' });

let n = 0;
const run = (outcome: FlakeRun['outcome'], events: NormalEvent[], execution: string): FlakeRun =>
  ({ execution, record: `r${n++}.json`, outcome, status: outcome, retry: 0, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [], startedAt: 0, durationMs: 100, stress: null, env: {}, policy: 'p', events, state: [] as NormalState[] }) as FlakeRun;

const passing = (e: string) => run('passed', [script(1), req(2, '/api/member'), res(20, '/api/member'), click(50)], e);
const failing = (e: string) => run('failed', [script(1), req(2, '/api/member'), click(15), res(60, '/api/member')], e);

function explanation(runs: FlakeRun[], title = 'reserving a reel'): Explanation {
  const alignment = alignRuns(runs);
  const hypotheses = assess(alignment, groupHypotheses(alignment, extractFacts(alignment)));
  const failed = runs.filter((r) => r.outcome === 'failed').length;
  return { test: { id: `id-${title}`, file: 'tests/a.spec.ts', titlePath: [title], project: 'chromium' }, setting: 'none', settings: [], passed: runs.length - failed, failed, executions: new Set(runs.map((r) => r.execution)).size, skipped: [], policies: ['p'], alignment, environment: [], environmentLeads: false, hypotheses } as Explanation;
}
const clean = () => ['flake-a', 'flake-b'].flatMap((e) => [...Array.from({ length: 6 }, () => passing(e)), ...Array.from({ length: 6 }, () => failing(e))]);

describe('wording', () => {
  test('a strong explanation reads "most likely", with the evidence; never "root cause"', () => {
    const result = explanation(clean());
    assert.equal(headline(result), 'Most likely explanation (strong): click button "Reserve <now>" before response GET /api/member.');
    const html = explanationHtml(result);
    assert.match(html, /Evidence: 12 of 12 failing runs, 0 of 12 passing runs\./);
    assert.doesNotMatch(html, /root cause/i);
  });

  test('too few runs: no explanation, only a candidate', () => {
    const result = explanation([passing('flake-a'), passing('flake-a'), failing('flake-a'), failing('flake-a')]);
    assert.match(headline(result), /^No explanation has enough evidence yet\. The best candidate: /);
  });
});

describe('the side-by-side page', () => {
  test('escapes text, has no scripts or links, and highlights the events the explanation is about', () => {
    const html = explanationHtml(explanation(clean()));
    assert.doesNotMatch(html, /<script|<a |href=|src=/);
    assert.doesNotMatch(html, /"Reserve <now>"/);
    assert.match(html, /&quot;Reserve &lt;now&gt;&quot;/);
    const hits = [...html.matchAll(/<li class="hit">(.*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
    assert.equal(hits.length, 4, hits.join('\n'));
    assert.ok(hits.every((h) => /click button|response GET \/api\/member/.test(h)));
    assert.match(html, /and 1 request or response for static files/);
  });

  test('pairs a failing run the lead holds in with a passing run it doesn\'t', () => {
    const result = explanation(clean());
    const pair = pickPair(result.alignment, result.hypotheses[0].lead)!;
    assert.equal(result.alignment.runs[pair.failing].outcome, 'failed');
    assert.equal(result.alignment.runs[pair.passing].outcome, 'passed');
    assert.ok(!result.hypotheses[0].lead.runs.has(pair.passing));
  });
});

describe('clusters', () => {
  test('signatures drop occurrence numbers, body hashes and ordinals', () => {
    assert.equal(signature({ kind: 'order', text: 'response GET /api/a #2 before click button "Go"' }), 'order: response GET /api/a before click button "Go"');
    assert.equal(signature({ kind: 'value', text: 'response GET /api/drafts had body a4f1428b' }), 'value: response GET /api/drafts body');
    assert.equal(signature({ kind: 'value', text: 'the 3rd click landed on div [testid=backdrop]' }), 'value: click landed on div [testid=backdrop]');
  });

  test('tests explained the same way cluster, ranked by tests times failure rate; unexplained tests stay out', () => {
    const a = explanation(clean(), 'reserve from the list');
    const b = explanation(clean(), 'reserve from the detail page');
    const unexplained = explanation([passing('flake-a'), failing('flake-a')], 'something else');
    const clusters = clusterTests([a, b, unexplained]);
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].signature, 'order: click button "Reserve <now>" before response GET /api/member');
    assert.deepEqual(clusters[0].tests.map((t) => t.title), ['[chromium] reserve from the list', '[chromium] reserve from the detail page']);
    assert.equal(clusters[0].score, 1);
  });
});
