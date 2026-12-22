// Pretend pull requests against the storefront, for the scripts that check `niddy select`
// (check-select.mjs) and that turn its answers into the site's swatch (swatch-data.mjs).
//
// They're made in a throwaway clone of this repo at HEAD, so the working tree here is never
// touched: the last run's map is saved there as HEAD's, files are edited, and
// `niddy select --base HEAD --json` runs from the clone's storefront.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
export const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const niddy = path.join(top, 'packages', 'niddy', 'bin', 'niddy.mjs');
const project = path.relative(top, root);

/** The last run's records, read directly, one per attempt. */
export function readRecords() {
  const runDir = path.join(root, '.niddy', 'runs', 'snapshot');
  return fs
    .readdirSync(runDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8')));
}

// These scripts run inside pull requests in CI: their title and labels mustn't reach select.
const quietEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_EVENT_PATH' && !k.startsWith('NIDDY_PR_')));

/**
 * Makes the clone and calls `use` with `app` (the clone's storefront directory) and
 * `pullRequest(edit, args?, env?)`, which starts from HEAD, calls `edit(app)` and gives what
 * `niddy select` answered. `ignore` lists files (relative to the storefront) to write into the
 * clone without them counting as changes. The clone is removed afterwards.
 */
export function withPullRequests(use, ignore = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-shop-pr-'));
  try {
    const clone = path.join(tmp, 'repo');
    execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
    execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
    const app = path.join(clone, project);
    execFileSync(process.execPath, [niddy, 'record', '--commit', head, '--out', path.join(app, '.niddy', 'maps', `${head}.json.gz`)], { cwd: root });
    // The clone has no node_modules; Playwright and niddy resolve from this repo's.
    // A symlink isn't a directory to git, so `node_modules/` in .gitignore misses it.
    fs.symlinkSync(path.join(top, 'node_modules'), path.join(clone, 'node_modules'), 'dir');
    fs.appendFileSync(path.join(clone, '.git', 'info', 'exclude'), ['/node_modules', ...ignore.map((f) => `/${project}/${f}`)].join('\n') + '\n');

    const pullRequest = (edit, args = [], env = {}) => {
      execFileSync('git', ['-C', clone, 'checkout', '-q', '--', '.']);
      execFileSync('git', ['-C', clone, 'clean', '-qfd', '--', project]);
      edit(app);
      return JSON.parse(execFileSync(process.execPath, [niddy, 'select', '--base', head, '--json', ...args], { cwd: app, encoding: 'utf8', env: { ...quietEnv, ...env } }));
    };
    return use({ app, pullRequest });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
