// The data branch: where the GitHub Action keeps main's maps and the audit ledger between runs.
//
// It's an ordinary branch (`niddy-data` by default) with no code on it, laid out per project:
//
//   <project>/maps/<commit>.json.gz   the maps `niddy record` wrote on main
//   <project>/maps/index.json         their commits, oldest first, for pruning
//   <project>/audit/ledger.jsonl      the audit ledger, only ever appended to
//   <project>/audit/classifications.jsonl
//
// <project> is the project's folder in the repository, empty at the top. Reading fetches the
// branch and copies its files into the project's .niddy folder. Writing builds a commit on top of
// what was fetched with git's plumbing, so the working tree and the checked-out branch are never
// touched, and pushes it. If someone else pushed first, the push is refused rather than forced:
// the caller fetches again, redoes its change on top and pushes again, so no ledger line is lost.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type DataBranch = {
  /** The top of the repository: git reads the paths here from there. */
  cwd: string;
  remote: string;
  branch: string;
  /** The project's folder in the repository, '' at the top. */
  prefix: string;
};

/** Where the fetched branch is kept locally, apart from any branch of the user's. */
const fetchedRef = (b: DataBranch) => `refs/niddy/${b.branch}`;

const git = (b: DataBranch, args: string[], env: NodeJS.ProcessEnv = process.env) => spawnSync('git', args, { cwd: b.cwd, encoding: 'utf8', env });

const prefixed = (b: DataBranch, file: string) => (b.prefix ? `${b.prefix}/${file}` : file);

/**
 * Fetches the branch and copies the project's files into `niddyDir`, replacing any with the same
 * name. Gives the commit fetched, or null when the branch doesn't exist yet.
 */
export function pullData(b: DataBranch, niddyDir: string): string | null {
  // In full, not --depth=1: a shallow fetch would mark the user's clone shallow.
  const fetched = git(b, ['fetch', '--quiet', '--no-tags', b.remote, `+refs/heads/${b.branch}:${fetchedRef(b)}`]);
  if (fetched.status !== 0) {
    // A missing branch is the first run; anything else is a real problem.
    if (/couldn't find remote ref|could not find remote ref/i.test(fetched.stderr)) {
      git(b, ['update-ref', '-d', fetchedRef(b)]);
      return null;
    }
    throw new Error(`Couldn't fetch ${b.branch} from ${b.remote}: ${fetched.stderr.trim()}`);
  }
  const commit = git(b, ['rev-parse', fetchedRef(b)]).stdout.trim();
  const listed = git(b, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit, '--', b.prefix ? `${b.prefix}/` : '.']).stdout;
  for (const file of listed.split('\0').filter(Boolean)) {
    const rel = b.prefix ? file.slice(b.prefix.length + 1) : file;
    const dest = path.join(niddyDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // Maps are gzipped: the blob's bytes, not text.
    fs.writeFileSync(dest, execFileSync('git', ['cat-file', 'blob', `${commit}:${file}`], { cwd: b.cwd, maxBuffer: 256 * 1024 * 1024 }));
  }
  return commit;
}

export type DataChange = {
  /** Files to add or replace: their path in the project's folder on the branch, and their local file. */
  write: { to: string; from: string }[];
  /** Paths in the project's folder on the branch to remove. */
  remove?: string[];
  message: string;
};

export type PushResult = { pushed: true; commit: string } | { pushed: false; rejected: boolean; error: string };

/**
 * Commits a change on top of `parent` (the commit pullData fetched, or null for a new branch)
 * and pushes it. `rejected` means someone else pushed first: fetch, redo the change, try again.
 */
export function pushData(b: DataBranch, parent: string | null, change: DataChange): PushResult {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-data-'));
  try {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: path.join(scratch, 'index'),
      GIT_AUTHOR_NAME: 'niddy',
      GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'niddy',
      GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
    };
    const run = (args: string[]) => {
      const result = git(b, args, env);
      if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
      return result.stdout.trim();
    };
    run(parent ? ['read-tree', parent] : ['read-tree', '--empty']);
    for (const { to, from } of change.write) {
      const blob = run(['hash-object', '-w', '--', from]);
      run(['update-index', '--add', '--cacheinfo', `100644,${blob},${prefixed(b, to)}`]);
    }
    for (const file of change.remove ?? []) run(['update-index', '--force-remove', '--', prefixed(b, file)]);
    const tree = run(['write-tree']);
    const commit = run(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', change.message]);
    const pushed = git(b, ['push', '--quiet', b.remote, `${commit}:refs/heads/${b.branch}`]);
    if (pushed.status === 0) return { pushed: true, commit };
    const rejected = /\[rejected\]|non-fast-forward|fetch first|stale info|already exists/i.test(pushed.stderr);
    return { pushed: false, rejected, error: pushed.stderr.trim() };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Adds a commit to the maps index (oldest first) and gives the commits whose maps to remove so
 * that `keep` remain. A commit already listed moves to the end.
 */
export function updateMapIndex(index: string[], commit: string, keep: number): { index: string[]; removed: string[] } {
  const next = [...index.filter((c) => c !== commit), commit];
  const removed = next.length > keep ? next.slice(0, next.length - keep) : [];
  return { index: next.slice(removed.length), removed };
}

/** Does a change against the branch until its push goes through: fetch, change, push, up to `attempts` times. */
export function withData(b: DataBranch, niddyDir: string, attempts: number, change: (parent: string | null) => DataChange | null): PushResult | null {
  let last: PushResult | null = null;
  for (let i = 0; i < attempts; i++) {
    const parent = pullData(b, niddyDir);
    const wanted = change(parent);
    if (!wanted) return null;
    last = pushData(b, parent, wanted);
    if (last.pushed || !last.rejected) return last;
  }
  return last;
}
