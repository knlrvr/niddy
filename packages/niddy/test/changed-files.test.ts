// Unit tests for the changed files of a pull request, on a temporary monorepo: the project is
// apps/web, and the lockfile sits at the repo root, as in niddy's own repo.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedFiles, mapPaths } from '../src/changed-files.ts';

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-changed-'));
after(() => fs.rmSync(repo, { recursive: true, force: true }));
const app = path.join(repo, 'apps', 'web');

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd: repo, encoding: 'utf8' }).trim();
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-qm', message);
  return git('rev-parse', 'HEAD');
};

// A file long enough that a rename with a small edit still reads as a rename.
const body = (name: string) => Array.from({ length: 20 }, (_, i) => `export const ${name}${i} = ${i};`).join('\n') + '\n';

git('init', '-q');
write('.gitignore', 'dist/\n');
write('package-lock.json', '{"lockfileVersion":3}\n');
write('apps/web/src/cart.ts', body('cart'));
write('apps/web/src/gone.ts', body('gone'));
write('apps/web/src/old-name.ts', body('price'));
write('apps/web/src/odd name ü.ts', body('odd'));
const base = commit('base');

git('checkout', '-q', '-b', 'feature');
write('apps/web/src/cart.ts', body('cart') + 'export const extra = 1;\n');
write('apps/web/src/added.ts', body('added'));
fs.rmSync(path.join(app, 'src', 'gone.ts'));
fs.rmSync(path.join(app, 'src', 'old-name.ts'));
write('apps/web/src/lib/new-name.ts', body('price') + '// moved\n');
write('apps/web/src/odd name ü.ts', body('odd') + '// edited\n');
write('package-lock.json', '{"lockfileVersion":3,"packages":{}}\n');
commit('feature');

const summary = (files: ReturnType<typeof changedFiles>) => files.map((f) => `${f.status} ${f.oldPath ? `${f.oldPath} -> ` : ''}${f.path}`);

describe('changedFiles', () => {
  test('gives added, modified, deleted and renamed files, relative to the project like a map', () => {
    assert.deepEqual(summary(changedFiles(base, { cwd: app })), [
      'modified ../../package-lock.json',
      'added src/added.ts',
      'modified src/cart.ts',
      'deleted src/gone.ts',
      'renamed src/old-name.ts -> src/lib/new-name.ts',
      'modified src/odd name ü.ts',
    ]);
  });

  test('keeps paths from the top of the repo too, and how alike a renamed file is', () => {
    const renamed = changedFiles(base, { cwd: app }).find((f) => f.status === 'renamed')!;
    assert.equal(renamed.repoPath, 'apps/web/src/lib/new-name.ts');
    assert.equal(renamed.oldRepoPath, 'apps/web/src/old-name.ts');
    assert.ok(renamed.similarity! >= 90 && renamed.similarity! < 100, String(renamed.similarity));
    assert.deepEqual(mapPaths(renamed), ['src/old-name.ts', 'src/lib/new-name.ts']);
    // From the top of the repo, a file's project path is its repo path.
    assert.deepEqual(changedFiles(base, { cwd: repo }).map((f) => f.path).sort(), changedFiles(base, { cwd: app }).map((f) => f.repoPath).sort());
  });

  test('counts uncommitted edits and untracked files, unless asked for committed changes only', () => {
    write('apps/web/src/gone-too.ts', 'untracked');
    write('apps/web/dist/app.js', 'ignored');
    fs.appendFileSync(path.join(app, 'src', 'lib', 'new-name.ts'), '// uncommitted\n');
    fs.rmSync(path.join(app, 'src', 'added.ts'));
    try {
      assert.deepEqual(summary(changedFiles(base, { cwd: app })), [
        'modified ../../package-lock.json',
        'modified src/cart.ts',
        'added src/gone-too.ts',
        'deleted src/gone.ts',
        'renamed src/old-name.ts -> src/lib/new-name.ts',
        'modified src/odd name ü.ts',
      ]);
      assert.ok(summary(changedFiles(base, { cwd: app, to: 'HEAD' })).includes('added src/added.ts'));
      assert.ok(!summary(changedFiles(base, { cwd: app, to: 'HEAD' })).includes('added src/gone-too.ts'));
    } finally {
      git('checkout', '-q', '--', '.');
      fs.rmSync(path.join(app, 'src', 'gone-too.ts'));
      fs.rmSync(path.join(app, 'dist'), { recursive: true });
    }
  });

  test('ignores git settings that would turn rename detection off or quote paths', () => {
    git('config', 'diff.renames', 'false');
    git('config', 'core.quotePath', 'true');
    try {
      assert.ok(summary(changedFiles(base, { cwd: app })).includes('renamed src/old-name.ts -> src/lib/new-name.ts'));
      assert.ok(summary(changedFiles(base, { cwd: app })).includes('modified src/odd name ü.ts'));
    } finally {
      git('config', '--unset', 'diff.renames');
      git('config', '--unset', 'core.quotePath');
    }
  });

  test('a merge base with no changes since gives nothing', () => {
    assert.deepEqual(changedFiles(git('rev-parse', 'HEAD'), { cwd: app }), []);
  });
});
