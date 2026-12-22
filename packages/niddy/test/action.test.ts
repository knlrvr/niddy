// Tests for the GitHub Action: the data branch it keeps maps and the ledger on, the pull request
// comment, and the action's commands end to end against a local "origin".

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER, upsertComment } from '../src/action/comment.ts';
import { pullData, pushData, updateMapIndex, withData, type DataBranch } from '../src/action/data-branch.ts';
import { readLedger } from '../src/audit.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const temp = (name: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `niddy-${name}-`));
  dirs.push(d);
  return d;
};
const run = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A bare "origin" with one commit on main, and clones of it. */
function origin() {
  const bare = temp('origin');
  run(bare, 'init', '-q', '--bare', '-b', 'main');
  const seed = temp('seed');
  run(seed, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(seed, 'README.md'), 'code\n');
  run(seed, 'add', '.');
  run(seed, 'commit', '-qm', 'code');
  run(seed, 'push', '-q', bare, 'main');
  const clone = () => {
    const dir = temp('clone');
    run(dir, 'clone', '-q', bare, '.');
    return dir;
  };
  return { bare, clone };
}

describe('the data branch', () => {
  test('a first pull finds nothing; a first push makes the branch, beside the code, with files under the project', () => {
    const { bare, clone } = origin();
    const a = clone();
    const b: DataBranch = { cwd: a, remote: 'origin', branch: 'niddy-data', prefix: 'apps/shop' };
    const niddyDir = path.join(a, 'apps', 'shop', '.niddy');
    assert.equal(pullData(b, niddyDir), null);
    assert.ok(!fs.existsSync(niddyDir));

    // Bytes that aren't text, as a gzipped map is.
    const map = path.join(temp('files'), 'map.json.gz');
    fs.writeFileSync(map, Buffer.from([0x1f, 0x8b, 0x00, 0xff, 0x0a, 0x0d, 0x80]));
    const head = run(a, 'rev-parse', 'HEAD');
    const pushed = pushData(b, null, { write: [{ to: 'maps/abc.json.gz', from: map }], message: 'niddy: map' });
    assert.equal(pushed.pushed, true);
    assert.equal(run(bare, 'ls-tree', '-r', '--name-only', 'niddy-data'), 'apps/shop/maps/abc.json.gz');
    // The checkout is as it was: same commit, same branch, nothing changed.
    assert.equal(run(a, 'rev-parse', 'HEAD'), head);
    assert.equal(run(a, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(run(a, 'status', '--porcelain'), '');

    // Another clone reads the same bytes back.
    const c = clone();
    const into = path.join(c, '.niddy');
    assert.ok(pullData({ ...b, cwd: c }, into));
    assert.deepEqual(fs.readFileSync(path.join(into, 'maps', 'abc.json.gz')), fs.readFileSync(map));
  });

  test("a push on top of an old fetch is refused, not forced, and redoing it keeps both changes", () => {
    const { bare, clone } = origin();
    const [a, c] = [clone(), clone()];
    const files = temp('files');
    const file = (name: string, text: string) => {
      fs.writeFileSync(path.join(files, name), text);
      return path.join(files, name);
    };
    const ba: DataBranch = { cwd: a, remote: 'origin', branch: 'niddy-data', prefix: '' };
    const bc: DataBranch = { ...ba, cwd: c };
    assert.ok(pushData(ba, null, { write: [{ to: 'audit/ledger.jsonl', from: file('l0', 'one\n') }], message: 'first' }).pushed);

    const parentA = pullData(ba, path.join(a, '.niddy'));
    const parentC = pullData(bc, path.join(c, '.niddy'));
    assert.ok(pushData(bc, parentC, { write: [{ to: 'audit/ledger.jsonl', from: file('l1', 'one\ntwo\n') }], message: 'c' }).pushed);
    const stale = pushData(ba, parentA, { write: [{ to: 'audit/ledger.jsonl', from: file('l2', 'one\nthree\n') }], message: 'a' });
    assert.deepEqual([stale.pushed, !stale.pushed && stale.rejected], [false, true]);
    assert.equal(run(bare, 'show', 'niddy-data:audit/ledger.jsonl'), 'one\ntwo');

    // withData fetches again and redoes the change on what it finds.
    const ledger = path.join(a, '.niddy', 'audit', 'ledger.jsonl');
    const redone = withData(ba, path.join(a, '.niddy'), 3, () => {
      fs.appendFileSync(ledger, 'three\n');
      return { write: [{ to: 'audit/ledger.jsonl', from: ledger }], message: 'a again' };
    });
    assert.equal(redone?.pushed, true);
    assert.equal(run(bare, 'show', 'niddy-data:audit/ledger.jsonl'), 'one\ntwo\nthree');
  });

  test('removes files, and a change that wants nothing pushes nothing', () => {
    const { bare, clone } = origin();
    const a = clone();
    const b: DataBranch = { cwd: a, remote: 'origin', branch: 'niddy-data', prefix: '' };
    const f = path.join(temp('files'), 'm');
    fs.writeFileSync(f, 'map');
    pushData(b, null, { write: [{ to: 'maps/old.json.gz', from: f }, { to: 'maps/new.json.gz', from: f }], message: 'two' });
    const before = run(bare, 'rev-parse', 'niddy-data');
    assert.equal(withData(b, path.join(a, '.niddy'), 3, () => null), null);
    assert.equal(run(bare, 'rev-parse', 'niddy-data'), before);
    withData(b, path.join(a, '.niddy'), 3, () => ({ write: [], remove: ['maps/old.json.gz'], message: 'prune' }));
    assert.equal(run(bare, 'ls-tree', '-r', '--name-only', 'niddy-data'), 'maps/new.json.gz');
  });

  test('the map index keeps the newest, and says which to remove', () => {
    assert.deepEqual(updateMapIndex(['a', 'b'], 'c', 3), { index: ['a', 'b', 'c'], removed: [] });
    assert.deepEqual(updateMapIndex(['a', 'b', 'c'], 'd', 2), { index: ['c', 'd'], removed: ['a', 'b'] });
    // A commit recorded again moves to the end.
    assert.deepEqual(updateMapIndex(['a', 'b'], 'a', 2), { index: ['b', 'a'], removed: [] });
  });
});

describe('upsertComment', () => {
  /** A stand-in for GitHub's API: pages of comments, and the writes it was asked for. */
  function github(pages: { id: number; body: string }[][]) {
    const calls: string[] = [];
    const fetchImpl = async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url.replace('https://api.example', '')}${init?.body ? ` ${JSON.parse(init.body).body.split('\n')[1]}` : ''}`);
      const page = Number(new URL(url).searchParams.get('page') ?? 1);
      return { ok: true, status: 200, json: async () => (method === 'GET' ? (pages[page - 1] ?? []) : {}) };
    };
    return { calls, fetchImpl };
  }
  const target = { api: 'https://api.example', repository: 'o/r', pullRequest: 7, token: 't' };

  test('creates the comment the first time, and updates it after, even on a later page', async () => {
    const empty = github([[{ id: 1, body: 'a person' }]]);
    assert.equal(await upsertComment(target, 'report one', empty.fetchImpl), 'created');
    assert.deepEqual(empty.calls, ['GET /repos/o/r/issues/7/comments?per_page=100&page=1', 'POST /repos/o/r/issues/7/comments report one']);

    const many = Array.from({ length: 100 }, (_, i) => ({ id: i, body: 'a person' }));
    const later = github([many, [{ id: 500, body: `${MARKER}\nreport one` }]]);
    assert.equal(await upsertComment(target, 'report two', later.fetchImpl), 'updated');
    assert.equal(later.calls.at(-1), 'PATCH /repos/o/r/issues/comments/500 report two');
  });

  test('an error from GitHub is thrown, for the action to turn into a warning', async () => {
    const denied = async () => ({ ok: false, status: 403, json: async () => ({}) });
    await assert.rejects(upsertComment(target, 'x', denied), /GitHub answered 403 to GET/);
  });
});

describe('action.yml', () => {
  const yml = fs.readFileSync(fileURLToPath(new URL('../../../action.yml', import.meta.url)), 'utf8');
  const block = yml.slice(yml.indexOf('\ninputs:\n'), yml.indexOf('\noutputs:\n'));
  // Inputs for the action's own later steps, which the script never sees.
  const forSteps = ['report-retention-days'];

  test('passes every input to the script, which reads each one', () => {
    const inputs = [...block.matchAll(/^ {2}([a-z-]+):$/gm)].map((m) => m[1]).filter((i) => !forSteps.includes(i)).sort();
    const passed = [...yml.matchAll(/^ {8}NIDDY_ACTION_([A-Z_]+): \$\{\{ inputs\.([a-z-]+) \}\}$/gm)];
    assert.deepEqual(passed.map((m) => m[2]).sort(), inputs);
    for (const [, name, input] of passed) assert.equal(name, input.toUpperCase().replace(/-/g, '_'));
    const script = fs.readFileSync(fileURLToPath(new URL('../src/action/run.ts', import.meta.url)), 'utf8');
    assert.deepEqual([...new Set([...script.matchAll(/input\('([a-z-]+)'/g)].map((m) => m[1]))].sort(), inputs);
    assert.match(yml, /run: node "\$GITHUB_ACTION_PATH\/packages\/niddy\/bin\/niddy-action\.mjs"/);
  });

  test('keeps the HTML report artifact 14 days unless told otherwise', () => {
    assert.match(block, /^ {2}report-retention-days:\n(?: {4}.*\n)*? {4}default: '14'$/m);
    const upload = yml.slice(yml.indexOf('uses: actions/upload-artifact@'));
    assert.match(upload, /^ {8}retention-days: \$\{\{ inputs\.report-retention-days \}\}$/m);
  });
});

describe('the action, end to end', () => {
  const action = fileURLToPath(new URL('../bin/niddy-action.mjs', import.meta.url));
  const repoModules = fileURLToPath(new URL('../../../node_modules', import.meta.url));
  const quiet = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GITHUB_') && !k.startsWith('NIDDY_')));

  const record = (id: string, title: string, status: string, touched: string[]) => ({
    schema: 6,
    run: 'r',
    mode: 'snapshot',
    test: { id, file: 'tests/cart.spec.ts', title, titlePath: [title], project: '', tags: [] },
    attempt: { retry: 0, repeatEachIndex: 0, status, durationMs: 10, startedAt: 1000, worker: 0, parallelIndex: 0, shard: null, earlierTestsInWorker: [] },
    incomplete: false,
    executed: touched,
    evaluated: [],
    touched,
    unmappedScripts: [],
    errors: [],
    env: { playwright: (JSON.parse(fs.readFileSync(path.join(repoModules, '@playwright', 'test', 'package.json'), 'utf8')) as { version: string }).version, browser: '140.0.0.0' },
  });
  const writeRun = (project: string, name: string, failing = false) => {
    const dir = path.join(project, '.niddy', 'runs', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '0.json'), JSON.stringify(record('t-reel', 'adds a reel', 'passed', ['src/cart.ts', 'src/price.ts'])));
    fs.writeFileSync(path.join(dir, '1.json'), JSON.stringify(record('t-total', 'shows the total', failing ? 'failed' : 'passed', ['src/cart.ts'])));
  };

  test('record and audit on main, then select on a pull request: runs, reports, audits, and a fork only warns', () => {
    const { bare, clone } = origin();
    const repo = clone();
    // The project in a folder of its own, as in a monorepo.
    const project = path.join(repo, 'web');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    fs.mkdirSync(path.join(project, 'tests'));
    fs.writeFileSync(path.join(repo, '.gitignore'), '.niddy/\nnode_modules\ntest-results/\n');
    fs.writeFileSync(path.join(project, 'src', 'cart.ts'), 'cart');
    fs.writeFileSync(path.join(project, 'src', 'price.ts'), 'price');
    fs.writeFileSync(path.join(project, 'package.json'), '{ "type": "module" }');
    fs.writeFileSync(path.join(project, 'playwright.config.ts'), "export default { testDir: 'tests' };\n");
    fs.writeFileSync(path.join(project, 'tests', 'cart.spec.ts'), "import { test } from '@playwright/test';\ntest('adds a reel', () => {});\ntest('shows the total', () => {});\n");
    fs.symlinkSync(repoModules, path.join(project, 'node_modules'), 'dir');
    run(repo, 'add', '.');
    run(repo, 'commit', '-qm', 'the project');
    run(repo, 'push', '-q', 'origin', 'main');
    const main = run(repo, 'rev-parse', 'HEAD');

    const files = temp('gh');
    const act = (command: string, extra: NodeJS.ProcessEnv = {}) =>
      spawnSync(process.execPath, [action], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...quiet, NIDDY_ACTION_COMMAND: command, NIDDY_ACTION_WORKING_DIRECTORY: 'web', ...extra },
      });

    // On main: the full run is saved as the map, then audited against the commit before.
    writeRun(project, 'main-run');
    const recorded = act('record', { NIDDY_ACTION_RUN: 'main-run' });
    assert.equal(recorded.status, 0, recorded.stdout + recorded.stderr);
    assert.equal(run(bare, 'ls-tree', '-r', '--name-only', 'niddy-data'), `web/maps/${main}.json.gz\nweb/maps/index.json`);
    assert.deepEqual(JSON.parse(run(bare, 'show', 'niddy-data:web/maps/index.json')), [main]);
    const audited = act('audit', { NIDDY_ACTION_RUN: 'main-run' });
    assert.equal(audited.status, 0, audited.stdout + audited.stderr);
    assert.match(audited.stdout, /0 raw misses\./);

    // A pull request, on a fresh checkout: nothing local but the code and the run's records.
    run(repo, 'checkout', '-qb', 'feature');
    fs.writeFileSync(path.join(project, 'src', 'price.ts'), 'price 2');
    run(repo, 'commit', '-qam', 'a new price');
    fs.rmSync(path.join(project, '.niddy'), { recursive: true });
    // The records the pull request's run leaves: this suite doesn't use niddy's fixture.
    writeRun(project, 'niddy-select', true);
    const event = (head: string) => {
      const file = path.join(files, `${head.replace('/', '-')}.json`);
      fs.writeFileSync(file, JSON.stringify({ pull_request: { number: 7, base: { ref: 'main', repo: { full_name: 'o/r' } }, head: { repo: { full_name: head } } } }));
      return file;
    };
    const summary = path.join(files, 'summary.md');
    const outputs = path.join(files, 'outputs');
    const selected = act('select', { GITHUB_EVENT_PATH: event('o/r'), GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: outputs });
    assert.equal(selected.status, 0, selected.stdout + selected.stderr);
    // Shadow mode, the default: the whole suite runs, and the run is audited.
    assert.match(selected.stdout, /Shadow mode: the whole suite runs/);
    assert.match(selected.stdout, /2 passed/);
    assert.match(fs.readFileSync(summary, 'utf8'), /^## niddy: 1 of 2 tests selected\n/);
    assert.match(fs.readFileSync(outputs, 'utf8'), /report-markdown=.*web\/\.niddy\/report\.md\nreport-html=.*web\/\.niddy\/report\.html\n/);
    assert.ok(fs.existsSync(path.join(project, '.niddy', 'report.html')));
    // The ledger on the branch: main's audit, then the pull request's, with its miss, chained.
    const ledgerCopy = path.join(files, 'ledger.jsonl');
    fs.writeFileSync(ledgerCopy, `${run(bare, 'show', 'niddy-data:web/audit/ledger.jsonl')}\n`);
    const { entries } = readLedger(ledgerCopy);
    assert.deepEqual(
      entries.map((e) => [e.pullRequest, e.misses.map((m) => m.id)]),
      [
        [null, []],
        [7, ['t-total']],
      ],
    );

    // An origin that refuses the push: a fork's pull request warns, the repository's own fails.
    fs.writeFileSync(path.join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\necho "no pushes here" >&2\nexit 1\n', { mode: 0o755 });
    const fork = act('select', { GITHUB_EVENT_PATH: event('someone/r') });
    assert.equal(fork.status, 0, fork.stdout + fork.stderr);
    assert.match(fork.stdout, /::warning::niddy: the audit isn't saved: a pull request from a fork can't push to niddy-data\./);
    const own = act('select', { GITHUB_EVENT_PATH: event('o/r') });
    assert.equal(own.status, 1);
    assert.match(own.stdout, /::error::niddy: couldn't save the audit to niddy-data: .*no pushes here[\s\S]*contents: write/);

    // A bad command says what it takes.
    assert.match(act('deploy').stdout, /::error::niddy: the command input must be record, select or audit, not "deploy"\./);
  });

  test("runs the project's installed niddy, from the bin its package.json names", () => {
    const { clone } = origin();
    const repo = clone();
    // An install shaped like the published package: no bin/ folder, the CLI under dist/. This
    // stand-in only says it ran.
    const installed = path.join(repo, 'node_modules', 'niddy');
    fs.mkdirSync(path.join(installed, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ name: 'niddy', type: 'module', bin: { niddy: './dist/cli.mjs' }, exports: { './package.json': './package.json' } }));
    fs.writeFileSync(path.join(installed, 'dist', 'cli.mjs'), "console.log(`installed niddy ran: ${process.argv.slice(2).join(' ')}`);\nprocess.exit(1);\n");
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
    run(repo, 'add', '.');
    run(repo, 'commit', '-qm', 'a project');
    const recorded = spawnSync(process.execPath, [action], { cwd: repo, encoding: 'utf8', env: { ...quiet, NIDDY_ACTION_COMMAND: 'record' } });
    assert.match(recorded.stdout, /installed niddy ran: record/);
    assert.match(recorded.stdout, /::error::niddy: niddy record failed/);
  });
});
