// The GitHub Action (action.yml at the top of the repository, through bin/niddy-action.mjs).
// Its inputs arrive as NIDDY_ACTION_* environment variables; GitHub's own come as GITHUB_*.
//
//   record  After the full suite ran on main: save the run as the commit's map on the data
//           branch (src/action/data-branch.ts), keeping the newest `keep-maps`.
//   select  On a pull request: fetch the maps and ledger, pick the tests and run them (or the
//           whole suite, in shadow mode or on a pull request sampled for audit), write the report
//           to the job summary, and optionally to a comment. When that run was a full one niddy
//           audits, append it to the ledger.
//   audit   After the full suite ran on main: append the run to the ledger.
//
// Saving to the data branch retries if someone else pushed first. A pull request from a fork
// can't push with its token, so its audit is shown in the summary but not saved.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upsertComment } from './comment.ts';
import { updateMapIndex, withData, type DataBranch, type PushResult } from './data-branch.ts';

const env = process.env;
const input = (name: string, fallback = '') => env[`NIDDY_ACTION_${name.toUpperCase().replace(/-/g, '_')}`]?.trim() || fallback;

const command = input('command');
const cwd = path.resolve(input('working-directory', '.'));
const niddyDir = path.join(cwd, '.niddy');
const ATTEMPTS = 5;

function fail(message: string): never {
  console.log(`::error::niddy: ${message}`);
  process.exit(1);
}
const warn = (message: string) => console.log(`::warning::niddy: ${message}`);

const git = (...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const top = git('rev-parse', '--show-toplevel').stdout.trim();
if (!top) fail(`${cwd} isn't in a git repository. Check out the code first, with fetch-depth: 0.`);

/** The project's niddy: the installed one, or the action's own copy. */
function niddyCli(): string {
  try {
    const pkg = createRequire(path.join(cwd, 'noop.js')).resolve('niddy/package.json');
    const bin = (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { bin: { niddy: string } }).bin.niddy;
    return path.join(path.dirname(pkg), bin);
  } catch {
    return fileURLToPath(new URL('../../bin/niddy.mjs', import.meta.url));
  }
}
const cli = niddyCli();
const niddy = (args: string[], extraEnv: NodeJS.ProcessEnv = {}, capture = false) =>
  spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env: { ...env, ...extraEnv }, stdio: capture ? 'pipe' : 'inherit' });

// Selection needs history: the merge base, and the commits since a map.
if (git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true') git('fetch', '--quiet', '--unshallow');

type Event = { pull_request?: { number: number; base: { ref: string; repo?: { full_name: string } }; head: { repo?: { full_name: string } | null } } };
let event: Event = {};
try {
  if (env.GITHUB_EVENT_PATH) event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
} catch {}
const pr = event.pull_request ?? null;
const fromFork = !!pr && pr.head.repo?.full_name !== pr.base.repo?.full_name;
if (pr) git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${pr.base.ref}:refs/remotes/origin/${pr.base.ref}`);
// A pull request against its base branch; a push to main against the commit before it.
const base = input('base', pr ? `origin/${pr.base.ref}` : 'HEAD^');
const prArgs = pr ? ['--pr', String(pr.number)] : [];

const data: DataBranch = { cwd: top, remote: 'origin', branch: input('data-branch', 'niddy-data'), prefix: path.relative(top, cwd).split(path.sep).join('/') };

/** Reports a save that didn't happen. A fork's pull request can't push; anything else fails the step. */
function saved(result: PushResult | null, what: string) {
  if (!result || result.pushed) return;
  const why = result.rejected ? `others kept pushing to ${data.branch} (${ATTEMPTS} tries)` : result.error;
  if (fromFork) warn(`${what} isn't saved: a pull request from a fork can't push to ${data.branch}. It's in the job summary.`);
  else fail(`couldn't save ${what} to ${data.branch}: ${why}. The job needs "permissions: contents: write".`);
}

const lines = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0);

/** Appends a run to the ledger on the data branch, redoing the audit on top of anything pushed meanwhile. */
function audit(run: string | null) {
  const ledger = path.join(niddyDir, 'audit', 'ledger.jsonl');
  const labels = path.join(niddyDir, 'audit', 'classifications.jsonl');
  const result = withData(data, niddyDir, ATTEMPTS, () => {
    const before = lines(ledger);
    const audited = niddy(['audit', '--base', base, ...(run ? ['--run', run] : []), ...prArgs]);
    if (audited.status !== 0) fail('niddy audit failed; see above.');
    // Not a run to audit: a pull request selective mode didn't sample.
    if (lines(ledger) === before) return null;
    return {
      write: [{ to: 'audit/ledger.jsonl', from: ledger }, ...(fs.existsSync(labels) ? [{ to: 'audit/classifications.jsonl', from: labels }] : [])],
      message: `niddy: audit ${pr ? `pull request #${pr.number}` : 'main'} at ${git('rev-parse', '--short=12', 'HEAD').stdout.trim()}`,
    };
  });
  saved(result, 'the audit');
}

switch (command) {
  case 'record': {
    const head = git('rev-parse', 'HEAD').stdout.trim();
    const keep = Number(input('keep-maps', '200'));
    if (!(Number.isInteger(keep) && keep > 0)) fail(`keep-maps must be a whole number above 0, not "${input('keep-maps')}".`);
    const indexFile = path.join(niddyDir, 'maps', 'index.json');
    const result = withData(data, niddyDir, ATTEMPTS, () => {
      // After the fetch, so a map fetched for the same commit can't replace this run's.
      const run = input('run');
      if (niddy(['record', ...(run ? ['--run', run] : [])]).status !== 0) fail('niddy record failed; see above.');
      const index = fs.existsSync(indexFile) ? (JSON.parse(fs.readFileSync(indexFile, 'utf8')) as string[]) : [];
      const next = updateMapIndex(index, head, keep);
      fs.writeFileSync(indexFile, `${JSON.stringify(next.index, null, 2)}\n`);
      return {
        write: [
          { to: `maps/${head}.json.gz`, from: path.join(niddyDir, 'maps', `${head}.json.gz`) },
          { to: 'maps/index.json', from: indexFile },
        ],
        remove: next.removed.map((c) => `maps/${c}.json.gz`),
        message: `niddy: map for ${head.slice(0, 12)}`,
      };
    });
    saved(result, 'the map');
    break;
  }

  case 'audit':
    audit(input('run') || null);
    break;

  case 'select': {
    withData(data, niddyDir, 1, () => null);
    const args = ['select', '--base', base, ...prArgs];
    const planned = niddy([...args, '--json'], {}, true);
    if (planned.status !== 0) fail(`niddy select failed: ${planned.stderr.trim()}`);
    const { plan, runAll } = JSON.parse(planned.stdout) as { plan: { runs: string; audited: boolean }; runAll: unknown[] };

    const markdown = path.join(niddyDir, 'report.md');
    const html = path.join(niddyDir, 'report.html');
    const runName = 'niddy-select';
    const playwrightArgs = input('playwright-args').split(/\s+/).filter(Boolean);
    const ran = niddy([...args, '--run', '--report', markdown, '--report', html, '--', ...playwrightArgs], { NIDDY_RUN: runName });

    if (env.GITHUB_STEP_SUMMARY && fs.existsSync(markdown)) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${fs.readFileSync(markdown, 'utf8')}\n`);
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `report-markdown=${markdown}\nreport-html=${html}\n`);
    if (input('comment') === 'true' && pr && fs.existsSync(markdown)) {
      try {
        const how = await upsertComment(
          { api: env.GITHUB_API_URL ?? 'https://api.github.com', repository: env.GITHUB_REPOSITORY ?? '', pullRequest: pr.number, token: input('github-token') },
          fs.readFileSync(markdown, 'utf8'),
        );
        console.log(`niddy: ${how} the report comment on pull request #${pr.number}.`);
      } catch (e) {
        warn(`couldn't comment on the pull request (${(e as Error).message}). The job needs "permissions: pull-requests: write"; a fork's pull request can't comment. The report is in the job summary.`);
      }
    }

    // A full run of a pull request that's audited: shadow mode, or one sampled for audit.
    if (pr && plan.audited && (plan.runs === 'everything' || runAll.length)) audit(runName);
    process.exitCode = ran.status ?? 1;
    break;
  }

  default:
    fail(`the command input must be record, select or audit, not "${command}".`);
}
