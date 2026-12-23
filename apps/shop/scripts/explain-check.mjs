// Validates Explain on the planted flakes (flakes/*.patch): in the flaky storefront, built with
// the working tree's niddy, each planted test is rerun with `niddy flake repro` until it has 10
// passing and 10 failing runs, then explained. Fails unless
//   - for at least 5 of the 6 planted flakes, the top hypothesis has the patch's expected
//     signature (its `Explanation:` line, or an `Also:` line naming the same cause another way)
//     and is labelled strong,
//   - no planted flake's top hypothesis is labelled strong with any other signature: a flake
//     Explain can't pin down may be left at suggestive or below, never told the wrong cause as
//     strong (an environment answer naming only some of the planted values is incomplete, not
//     wrong), and
//   - the noise test (Kind: noise), which fails at random, gets no explanation at all: nothing
//     at suggestive or above.
//
// A flake whose result misses is reproduced and explained once more from fresh runs, and the
// second result is the one judged: Explain is statistics on random runs, and on a busy machine
// two facts can separate the runs equally or a worker slot can line up with failures by chance.
// A real regression is wrong both times. The output says which flakes needed the second try, and
// what the first said.
//
//   node scripts/explain-check.mjs [<flake name>...] [--write] [--keep <dir>]
//
// --write writes the table to flakes/EXPLAINED.md; --keep leaves the clone in <dir>/repo.
//
// Every attempt is also logged (scripts/attempts-reporter.mjs) to .niddy/explain-check/<flake>.jsonl
// with its worker slot and error, and each flake's failures are summarized by error and slot, so a
// failing check says how the runs failed. Each flake's explanation is saved there too
// (<flake>.explain.json), and a flake the check fails on gets its top hypotheses printed. Its
// recorded runs and manifest are copied to <flake>-runs/, an output folder of their own, so a
// failure in CI (whose artifact holds .niddy/) can be explained again on the same runs:
//   npx niddy flake explain "<test>" --dir <flake>-runs

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { signature } from '../../../packages/niddy/src/flake/report.ts';
import { flakesDir, readFlakes, withFlakyShop } from './flaky-shop.mjs';

const REQUIRED = 5;

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const keep = option('--keep');
const attemptsDir = path.join(flakesDir, '..', '.niddy', 'explain-check');
fs.rmSync(attemptsDir, { recursive: true, force: true });
fs.mkdirSync(attemptsDir, { recursive: true });
const reporter = path.join(import.meta.dirname, 'attempts-reporter.mjs');
const write = args.includes('--write');
const flakes = readFlakes(args.filter((a) => !a.startsWith('--')));

/** Copies a flake's manifest and the runs it lists into `to`, laid out as an output folder. */
function saveRuns(manifestFile, to) {
  const outDir = path.dirname(path.dirname(manifestFile));
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.mkdirSync(path.join(to, 'flakes'), { recursive: true });
  fs.copyFileSync(manifestFile, path.join(to, 'flakes', path.basename(manifestFile)));
  for (const { run } of manifest.executions) fs.cpSync(path.join(outDir, 'runs', run), path.join(to, 'runs', run), { recursive: true });
}

// The planted signature, or another the patch names for the same cause (its Also: lines).
const isPlanted = (r, sig) => sig === r.flake.explanation || r.flake.also.includes(sig);
const right = (r) => !r.error && isPlanted(r, r.got) && r.top.confidence === 'strong';
// An environment answer naming some of the planted values (one of two time zones) is incomplete,
// not another cause: it isn't explained as planted, and it isn't wrong.
const environmentValues = (sig) => {
  const m = /^environment: (.+?) is (.+)$/.exec(sig ?? '');
  return m ? { key: m[1], values: m[2].split(/, | or /) } : null;
};
const narrower = (got, planted) => {
  const g = environmentValues(got);
  const p = environmentValues(planted);
  return !!g && !!p && g.key === p.key && g.values.every((v) => p.values.includes(v));
};
const wrongStrong = (r) => !r.error && r.top?.confidence === 'strong' && !isPlanted(r, r.got) && !narrower(r.got, r.flake.explanation);
const quiet = (r) => !r.error && r.reported.length === 0;
/** Whether a flake's result is what the check asks of it. */
const ok = (r) => (r.flake.kind === 'noise' ? quiet(r) : right(r));

/** Deletes a flake's manifest and the runs it lists, so the next repro starts from nothing. */
function dropRuns(manifestFile) {
  const outDir = path.dirname(path.dirname(manifestFile));
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  for (const { run } of manifest.executions) fs.rmSync(path.join(outDir, 'runs', run), { recursive: true, force: true });
  fs.rmSync(manifestFile, { force: true });
}

const rows = withFlakyShop(
  flakes,
  (app) => {
    const niddy = path.join(app, '..', '..', 'packages', 'niddy', 'bin', 'niddy.mjs');
    // CI=1: Playwright starts its own server rather than reuse one on the port.
    const env = { ...process.env, CI: '1', NEXT_TELEMETRY_DISABLED: '1' };
    const node = (cliArgs, extraEnv = {}) => spawnSync(process.execPath, [niddy, ...cliArgs], { cwd: app, env: { ...env, ...extraEnv }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    /** Reproduces and explains one flake from fresh runs; `try_` 2 is the rerun. */
    const attempt = (flake, try_) => {
      const suffix = try_ === 1 ? '' : `-${try_}`;
      console.log(`${flake.name}: reproducing "${flake.test}"${try_ === 1 ? '' : ' again, from fresh runs'}…`);
      const attempts = path.join(attemptsDir, `${flake.name}${suffix}.jsonl`);
      const repro = node(['flake', 'repro', flake.test, '--playwright-config', 'playwright.flaky.config.ts', '--json', ...flake.repro, '--', '--reporter', `dot,${reporter}`], { NIDDY_ATTEMPTS_FILE: attempts });
      if (repro.status !== 0) return { flake, error: `repro failed: ${`${repro.stdout}\n${repro.stderr}`.trim().split('\n').slice(-8).join('\n')}` };
      const manifest = JSON.parse(repro.stdout).manifest;
      const explained = node(['flake', 'explain', flake.test, '--json', '--top', '10']);
      if (explained.status !== 0) return { flake, manifest, error: `explain failed: ${explained.stderr.trim()}` };
      fs.writeFileSync(path.join(attemptsDir, `${flake.name}${suffix}.explain.json`), explained.stdout);
      saveRuns(manifest, path.join(attemptsDir, `${flake.name}-runs${suffix}`));
      const result = JSON.parse(explained.stdout);
      const top = result.hypotheses[0] ?? null;
      const reported = result.hypotheses.filter((h) => h.confidence !== 'not enough evidence');
      return { flake, manifest, result, top, got: top ? signature(top.lead) : null, reported, attempts };
    };
    return flakes.map((flake) => {
      const first = attempt(flake, 1);
      if (ok(first)) return first;
      // Explain is statistics on random runs, so a flake it gets wrong once is reproduced again
      // from fresh runs, and only a second wrong answer counts: a real regression is wrong both
      // times, a chance result seldom twice. The first runs are dropped, as repro would count them.
      if (first.manifest) dropRuns(first.manifest);
      return { ...attempt(flake, 2), first };
    });
  },
  { keep, workingNiddy: true },
);

const planted = rows.filter((r) => r.flake.kind !== 'noise');
const noise = rows.filter((r) => r.flake.kind === 'noise');

/** The flake's own attempts, failures grouped by error, with each slot's count. */
const failureSummary = (r) => {
  if (!r.attempts || !fs.existsSync(r.attempts)) return [];
  const lines = fs.readFileSync(r.attempts, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.title === r.flake.test);
  const slots = [...new Set(lines.map((a) => a.parallelIndex))].sort();
  const bySlot = (as) => slots.map((s) => `slot ${s}: ${as.filter((a) => a.parallelIndex === s).length}`).join(', ');
  const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
  const out = [`${r.flake.name}: ${lines.length} attempts; passed by slot (${bySlot(lines.filter((a) => a.status === 'passed'))}); median ms by slot (${slots.map((s) => `slot ${s}: ${median(lines.filter((a) => a.parallelIndex === s).map((a) => a.durationMs))}`).join(', ')})`];
  const errors = new Map();
  for (const a of lines.filter((a) => a.status !== 'passed')) {
    const key = `${a.status}: ${(a.error ?? 'no error message').replace(/\d+(\.\d+)?ms/g, 'Nms')}`;
    errors.set(key, [...(errors.get(key) ?? []), a]);
  }
  for (const [error, as] of [...errors].sort((a, b) => b[1].length - a[1].length)) out.push(`  ${as.length} × ${error} (${bySlot(as)})`);
  return out;
};

const cell = (s) => String(s).replace(/\|/g, '\\|');
const table = [
  '| Flake | Runs (failed / passed) | Top hypothesis | Label | Evidence | As planted |',
  '| --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => {
    if (r.error) return `| \`${r.flake.name}\` | | ${cell(r.error.split('\n')[0])} | | | no |`;
    const t = r.top;
    const evidence = t ? `${t.failing.with} of ${t.failing.of} failing, ${t.passing.with} of ${t.passing.of} passing` : '';
    const verdict = r.flake.kind === 'noise' ? (quiet(r) ? 'yes: nothing reported' : `no: ${r.reported.length} reported`) : right(r) ? 'yes' : narrower(r.got, r.flake.explanation) ? `partly: planted ${cell(r.flake.explanation)}` : `no: expected ${cell(r.flake.explanation)}`;
    return `| \`${r.flake.name}\` | ${r.result.failed} / ${r.result.passed} | ${t ? cell(r.got) : 'none'} | ${t?.confidence ?? ''} | ${evidence} | ${verdict}${r.first ? ' (second try)' : ''} |`;
  }),
].join('\n');
console.log(`\n${table}\n`);
/** One result in a line: its top hypothesis, label and evidence, or its error. */
const said = (r) =>
  r.error ? r.error.split('\n')[0] : r.top ? `${r.got} [${r.top.confidence}], ${r.top.failing.with} of ${r.top.failing.of} failing, ${r.top.passing.with} of ${r.top.passing.of} passing` : 'no hypothesis';
const retried = rows.filter((r) => r.first);
if (retried.length) console.log(['Explained again from fresh runs after a first result that missed:', ...retried.map((r) => `  ${r.flake.name}: first ${said(r.first)}; then ${said(r)}${ok(r) ? '' : ' (missed again)'}`)].join('\n'), '\n');
console.log(['How each flake failed, by worker slot:', ...rows.flatMap(failureSummary)].join('\n'), '\n');

const problems = [];
const rightCount = planted.filter(right).length;
if (planted.length && rightCount < Math.min(REQUIRED, planted.length)) problems.push(`${rightCount} of ${planted.length} planted flakes explained as planted, at strong; at least ${Math.min(REQUIRED, planted.length)} must be`);
for (const r of planted) if (wrongStrong(r)) problems.push(`${r.flake.name}: labelled strong for ${r.got}, but the planted cause is ${r.flake.explanation}`);
for (const r of noise) if (!quiet(r)) problems.push(`${r.flake.name}: ${r.error ?? `reported ${r.reported.map((h) => `${signature(h.lead)} [${h.confidence}]`).join('; ')}`}`);
for (const r of planted) if (r.error) problems.push(`${r.flake.name}: ${r.error}`);

if (write) {
  const intro = `# Planted flakes: what Explain says\n\nWritten by \`node scripts/explain-check.mjs --write\`: each planted test in the flaky storefront was rerun with \`niddy flake repro\` until it had 10 passing and 10 failing runs, then explained with \`niddy flake explain\`. At least ${REQUIRED} of the ${planted.length} planted flakes must have the expected explanation (or another its patch names for the same cause) first, labelled strong, no planted flake may lead with any other explanation labelled strong, and the noise test must get no explanation. A flake that misses is explained once more from fresh runs, and that result is the one shown.\n\n`;
  fs.writeFileSync(path.join(flakesDir, 'EXPLAINED.md'), `${intro}${table}\n`);
}
if (problems.length) {
  // What else Explain considered, for each flake the check fails on.
  const failing = rows.filter((r) => !r.error && r.result && (r.flake.kind === 'noise' ? !quiet(r) : !right(r)));
  for (const r of failing) {
    console.error(`\n${r.flake.name}: top hypotheses`);
    r.result.hypotheses.slice(0, 5).forEach((h, i) =>
      console.error(`  ${i + 1}. ${signature(h.lead)} [${h.confidence}]: ${h.failing.with} of ${h.failing.of} failing, ${h.passing.with} of ${h.passing.of} passing; effect ${h.effect.toFixed(2)}, score ${h.score.toFixed(3)}, q ${h.q.toPrecision(2)}`),
    );
  }
  console.error('');
  console.error(problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Explain check passed: ${rightCount} of ${planted.length} planted flakes explained as planted, at strong${noise.length ? ', and the noise test got no explanation' : ''}.`);
