// Runs `niddy flake repro` on the coin flip (tests/repro), with CPU throttling and added latency,
// and fails unless:
//   - it stops once it has 3 passing and 3 failing runs (--min 3), within --max 40;
//   - every batch is in the manifest with the stress it ran under, as a run folder of its own;
//   - every record says the stress, and has an event recording, though the config leaves events off;
//   - the latency took effect: the page's own request took at least the added 80 ms;
//   - run again under the same stress, it adds no batch, as it already has enough;
//   - run under other stress, it starts counting from zero;
//   - `niddy flake explain` compares exactly the runs repro collected under the setting it picks,
//     labels nothing about a coin flip strong, writes an HTML report calling nothing an
//     explanation, and `flake clusters` clusters nothing;
//   - `flake verify` delays the session response by 300 ms in its intervention batches and not
//     in its controls.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const niddy = path.join(root, '..', '..', 'packages', 'niddy', 'bin', 'niddy.mjs');
const outDir = path.join(root, '.niddy');
fs.rmSync(path.join(outDir, 'flakes'), { recursive: true, force: true });
for (const run of fs.existsSync(path.join(outDir, 'runs')) ? fs.readdirSync(path.join(outDir, 'runs')) : []) {
  if (run.startsWith('flake-')) fs.rmSync(path.join(outDir, 'runs', run), { recursive: true, force: true });
}

/** Runs repro on the coin flip. `options` override the defaults: --min 3 --max 40 --batch 6. */
const repro = (options = {}) => {
  const all = { min: '3', max: '40', batch: '6', ...options };
  const args = Object.entries(all).flatMap(([k, v]) => [`--${k}`, String(v)]);
  return JSON.parse(
    execFileSync(process.execPath, [niddy, 'flake', 'repro', 'a coin flip', '--playwright-config', 'playwright.repro.config.ts', '--json', ...args], { cwd: root, encoding: 'utf8' }),
  );
};

const problems = [];
const check = (ok, what) => ok || problems.push(what);

const first = repro({ cpu: 2, latency: 80 });
check(first.enough && first.passed >= 3 && first.failed >= 3, `repro stopped without enough runs: ${JSON.stringify(first)}`);
const manifest = JSON.parse(fs.readFileSync(first.manifest, 'utf8'));
check(manifest.executions.length === first.executions && first.executions >= 1, `manifest has ${manifest.executions.length} batches, repro reported ${first.executions}`);
check(new Set(manifest.executions.map((e) => e.run)).size === manifest.executions.length, 'two batches share a run folder');
for (const e of manifest.executions) {
  check(JSON.stringify(e.stress) === JSON.stringify({ cpu: 2, latency: 80 }), `batch ${e.run} ran under ${JSON.stringify(e.stress)}`);
  const runDir = path.join(outDir, 'runs', e.run);
  const records = fs.readdirSync(runDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
  check(records.length === e.passed + e.failed, `batch ${e.run} has ${records.length} records for ${e.passed + e.failed} attempts`);
  for (const r of records) {
    check(JSON.stringify(r.stress) === JSON.stringify({ cpu: 2, latency: 80 }), `${r.test.title} record says stress ${JSON.stringify(r.stress)}`);
    check(r.events, `${r.test.title} in ${e.run} has no event recording`);
    if (!r.events) continue;
    const events = JSON.parse(fs.readFileSync(path.join(runDir, r.events.file), 'utf8')).events;
    const page = events.find((ev) => ev.kind === 'response' && ev.id === events.find((q) => q.kind === 'request' && q.url.endsWith('/events.html'))?.id);
    check(page && page.durationMs >= 80, `the page's request took ${page?.durationMs} ms under 80 ms of added latency`);
  }
}

const again = repro({ cpu: 2, latency: 80 });
check(again.executions === first.executions, `run again under the same stress, it added ${again.executions - first.executions} batches`);
const other = repro({ min: 1, max: 6 });
check(other.executions === 1 && other.attempts === 6, `under no stress it should start from zero and run one batch of 6, not ${JSON.stringify(other)}`);

const explained = JSON.parse(execFileSync(process.execPath, [niddy, 'flake', 'explain', 'a coin flip', '--setting', 'cpu2-latency80', '--json'], { cwd: root, encoding: 'utf8' }));
check(explained.passed === first.passed && explained.failed === first.failed, `explain compared ${explained.passed} passing and ${explained.failed} failing runs, repro collected ${first.passed} and ${first.failed}`);
check(explained.executions === first.executions && explained.skipped.length === 0, `explain used ${explained.executions} batches and left out ${explained.skipped.length} attempts`);
check(explained.reference.length >= 1 && explained.reference[0].label === 'w0 start', `explain's reference windows: ${JSON.stringify(explained.reference)}`);
check(explained.hypotheses.every((h) => h.confidence !== 'strong'), `a coin flip has no strong explanation: ${explained.hypotheses.map((h) => `${h.lead.text} [${h.confidence}]`).join('; ') || 'none'}`);
const htmlFile = path.join(root, '.niddy', 'flakes', 'coin.html');
execFileSync(process.execPath, [niddy, 'flake', 'explain', 'a coin flip', '--setting', 'cpu2-latency80', '--html', htmlFile], { cwd: root, encoding: 'utf8' });
const html = fs.readFileSync(htmlFile, 'utf8');
check(html.startsWith('<!DOCTYPE html>') && !/<script|root cause/i.test(html) && /No explanation has enough evidence yet|Nothing is more common/.test(html), `explain --html wrote: ${html.slice(0, 300)}`);
const clusters = JSON.parse(execFileSync(process.execPath, [niddy, 'flake', 'clusters', '--json'], { cwd: root, encoding: 'utf8' }));
check(clusters.tests >= 1 && clusters.clusters.length === 0 && clusters.errors.length === 0, `flake clusters put a coin flip in a cluster: ${JSON.stringify(clusters)}`);

// flake verify: the delay reaches the page in the intervention batches, and only there.
const verifyStart = Date.now();
const verified = JSON.parse(
  execFileSync(process.execPath, [niddy, 'flake', 'verify', 'a coin flip', '--playwright-config', 'playwright.repro.config.ts', '--delay', 'GET /api/session.json', '--ms', '300', '--runs', '2', '--batch', '1', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NIDDY_EVENTS: '1' },
  }),
);
check(verified.control.passed + verified.control.failed === 2 && verified.intervened.passed + verified.intervened.failed === 2 && typeof verified.supported === 'boolean', `flake verify returned ${JSON.stringify(verified)}`);
const verifyRuns = fs.readdirSync(path.join(outDir, 'runs')).filter((d) => d.startsWith('verify-') && fs.statSync(path.join(outDir, 'runs', d)).mtimeMs >= verifyStart);
check(verifyRuns.length === 4, `flake verify left ${verifyRuns.length} run folders, not 4`);
for (const run of verifyRuns) {
  const runDir = path.join(outDir, 'runs', run);
  for (const f of fs.readdirSync(runDir).filter((x) => x.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8'));
    const events = r.events ? JSON.parse(fs.readFileSync(path.join(runDir, r.events.file), 'utf8')).events : [];
    const request = events.find((ev) => ev.kind === 'request' && ev.url.includes('/api/session.json'));
    const session = events.find((ev) => ev.kind === 'response' && ev.id === request?.id);
    const delayed = run.includes('-delay-');
    check(session && (delayed ? session.durationMs >= 300 : session.durationMs < 300), `in ${run}, the session response took ${session?.durationMs} ms${delayed ? ', under the 300 ms delay' : ', though the control has no delay'}`);
  }
}

if (problems.length) {
  console.error(`Repro check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(`Repro check passed: ${first.passed} passed and ${first.failed} failed in ${first.executions} batch${first.executions === 1 ? '' : 'es'} under cpu2-latency80, events recorded and the latency applied.`);
