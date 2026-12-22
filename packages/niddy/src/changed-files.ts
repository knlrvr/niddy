// The files a pull request changed since its merge base, with git's rename detection, so a
// renamed file can be looked up in the map under the path its tests touched it at.
//
// By default the working tree counts too: uncommitted edits and untracked files are changes, so
// running selection locally before committing never skips a test for an edit git hasn't seen
// yet. In CI the working tree is the pull request's HEAD, so the answer is the same as diffing
// <merge-base>...HEAD.
//
// Paths come two ways. `path` is relative to the project directory (where Playwright runs), the
// same as the paths in a map; a file outside the project starts with ../. `repoPath` is
// relative to the top of the repository.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export type ChangedFile = {
  status: ChangeStatus;
  /** Relative to the project directory, as in a map. For a deletion, where the file was. */
  path: string;
  repoPath: string;
  /** A renamed file's path before the rename: the one the map knows it by. */
  oldPath?: string;
  oldRepoPath?: string;
  /** How alike git found the old and new file, in percent. */
  similarity?: number;
};

export type ChangedFilesOptions = {
  /** The project directory, where Playwright runs (default: the working directory). */
  cwd?: string;
  /**
   * Diff up to this commit (HEAD, say) instead of the working tree, leaving out uncommitted edits
   * and untracked files.
   */
  to?: string;
};

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

// git's one-letter statuses. T (a file became a symlink, say) and U (unmerged) are edits to the
// same path. C only comes with copy detection, which isn't asked for.
const STATUS: Record<string, ChangeStatus> = { A: 'added', M: 'modified', T: 'modified', U: 'modified', D: 'deleted', R: 'renamed' };

/** Every file changed since `mergeBase` (any commit), sorted by project path. */
export function changedFiles(mergeBase: string, options: ChangedFilesOptions = {}): ChangedFile[] {
  // git names the top of the repo with symlinks resolved (/private/var/... on macOS, not
  // /var/...), so resolve the project directory the same way before relating the two.
  const cwd = fs.realpathSync(path.resolve(options.cwd ?? process.cwd()));
  const top = fs.realpathSync(git(cwd, ['rev-parse', '--show-toplevel']).trim());
  const fromTop = (repoPath: string) => path.relative(cwd, path.join(top, repoPath)).split(path.sep).join('/');

  // -z: paths come raw, NUL-separated, so spaces, quotes and non-ASCII names survive.
  const args = ['-C', top, 'diff', '--name-status', '-z', '-M', '--no-ext-diff', '--no-textconv', mergeBase];
  const fields = git(cwd, options.to ? [...args, options.to] : args).split('\0');
  const changes: ChangedFile[] = [];
  for (let i = 0; i < fields.length - 1; ) {
    const code = fields[i++];
    const status = STATUS[code[0]];
    if (!status) throw new Error(`git diff gave a status niddy doesn't know: "${code}"`);
    if (status === 'renamed') {
      const oldRepoPath = fields[i++];
      const repoPath = fields[i++];
      changes.push({ status, path: fromTop(repoPath), repoPath, oldPath: fromTop(oldRepoPath), oldRepoPath, similarity: Number(code.slice(1)) });
    } else {
      const repoPath = fields[i++];
      changes.push({ status, path: fromTop(repoPath), repoPath });
    }
  }

  if (!options.to) {
    for (const repoPath of git(cwd, ['-C', top, 'ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
      changes.push({ status: 'added', path: fromTop(repoPath), repoPath });
    }
  }
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The paths to look a change up by in a map: a renamed file under both its old and new path. */
export function mapPaths(change: ChangedFile): string[] {
  return change.oldPath ? [change.oldPath, change.path] : [change.path];
}
