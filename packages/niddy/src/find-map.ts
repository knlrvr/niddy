// Finds the map a pull request is selected from: the one recorded at the merge base with its base
// branch. When the merge base has no map (its CI run failed, or was skipped), the newest map
// among its ancestors stands in, and every file changed since that map's commit is returned, so
// selection adds them to the pull request's diff. An older map costs extra tests, never missed
// ones.
//
// Maps are read from <dir>/maps/<commit>.json.gz, as `niddy record` writes them.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { changedFiles, mapPaths } from './changed-files.ts';
import { readMap, type CoverageMap } from './coverage-map.ts';

export type FoundMap = {
  found: true;
  mergeBase: string;
  /** The commit the map was recorded at: the merge base, or an ancestor of it. */
  mapCommit: string;
  file: string;
  map: CoverageMap;
  /**
   * How far back from the merge base the map is, counting the merge base's ancestors newest first
   * (git's topological order): 0 when it's the merge base's own.
   */
  commitsBack: number;
  /**
   * Files changed between the map's commit and the merge base, relative to the project directory
   * as in the map, old and new paths of a rename both listed. Empty when the map is the merge
   * base's own.
   */
  changedSinceMap: string[];
  /** Newer maps that were found but couldn't be read, and why. */
  skipped: string[];
};

export type NoMap = {
  found: false;
  mergeBase: string;
  /** Why selection has to run everything. */
  reason: string;
  skipped: string[];
};

export type FindMapOptions = {
  /** The folder holding maps/ (default .niddy). */
  dir?: string;
  /** The working directory: the git repo the pull request is checked out in. */
  cwd?: string;
  /** How many commits to look back from the merge base, the merge base included (default 100). */
  maxCommits?: number;
};

export class FindMapError extends Error {}

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    const stderr = (e as { stderr?: string }).stderr?.trim();
    throw new FindMapError(`git ${args.join(' ')} failed${stderr ? `: ${stderr}` : ''}`);
  }
}

/** The merge base of HEAD and `base`, with a useful message when there isn't one. */
export function mergeBase(base: string, cwd: string): string {
  try {
    git(cwd, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  } catch {
    throw new FindMapError(`"${base}" isn't a branch or commit here. Fetch it first (in CI: fetch the base branch, or check out with fetch-depth: 0).`);
  }
  try {
    return git(cwd, ['merge-base', base, 'HEAD']);
  } catch {
    const shallow = git(cwd, ['rev-parse', '--is-shallow-repository']) === 'true';
    throw new FindMapError(
      shallow
        ? `HEAD and "${base}" have no merge base in this shallow clone. Fetch more history (in CI: check out with fetch-depth: 0).`
        : `HEAD and "${base}" share no history.`,
    );
  }
}

export function findMapForBase(base: string, options: FindMapOptions = {}): FoundMap | NoMap {
  const cwd = options.cwd ?? process.cwd();
  const mapsDir = path.resolve(cwd, options.dir ?? '.niddy', 'maps');
  const maxCommits = options.maxCommits ?? 100;
  const head = mergeBase(base, cwd);

  // Newest first, each commit after all its children.
  const commits = git(cwd, ['rev-list', '--topo-order', `--max-count=${maxCommits}`, head]).split('\n').filter(Boolean);
  const skipped: string[] = [];
  for (const [i, commit] of commits.entries()) {
    const file = path.join(mapsDir, `${commit}.json.gz`);
    if (!fs.existsSync(file)) continue;
    let map: CoverageMap;
    try {
      map = readMap(file);
    } catch (e) {
      skipped.push(`${commit.slice(0, 12)}: ${(e as Error).message}`);
      continue;
    }
    // Paths relative to the project, as the map has them; a renamed file under both names.
    const changedSinceMap = i === 0 ? [] : [...new Set(changedFiles(commit, { cwd, to: head }).flatMap(mapPaths))].sort();
    return { found: true, mergeBase: head, mapCommit: commit, file, map, commitsBack: i, changedSinceMap, skipped };
  }

  const searched = commits.length === maxCommits ? `the ${maxCommits} commits up to` : 'any commit up to';
  return {
    found: false,
    mergeBase: head,
    reason: `No readable map in ${path.relative(cwd, mapsDir) || '.'} for ${searched} the merge base ${head.slice(0, 12)}.`,
    skipped,
  };
}
