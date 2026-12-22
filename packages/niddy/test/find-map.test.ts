// Unit tests for finding a pull request's map, on a temporary git repo:
//
//   main:     c1 ── c2 ── c3 ── c4
//                           \
//   feature:                 f1 ── f2   (HEAD)
//
// The merge base of feature and main is c3. Each test writes maps for some commits and checks
// which one is picked.

import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildMap, writeMap } from '../src/coverage-map.ts';
import { mapPaths } from '../src/changed-files.ts';
import { FindMapError, findMapForBase, type FoundMap } from '../src/find-map.ts';

/** The paths to add to the diff: a renamed file under both names. */
const paths = (found: FoundMap) => [...new Set(found.changedSinceMap.flatMap(mapPaths))].sort();

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-find-map-'));
after(() => fs.rmSync(repo, { recursive: true, force: true }));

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

git('init', '-q');
fs.writeFileSync(path.join(repo, '.gitignore'), '.niddy/\n');
write('src/cart.ts', 'cart 1');
write('src/price.ts', 'price 1');
write('src/old-name.ts', 'renamed later');
write('src/gone.ts', 'deleted later');
const c1 = commit('c1');
write('src/cart.ts', 'cart 2');
fs.renameSync(path.join(repo, 'src/old-name.ts'), path.join(repo, 'src/new-name.ts'));
const c2 = commit('c2');
fs.rmSync(path.join(repo, 'src/gone.ts'));
write('src/added.ts', 'new');
const c3 = commit('c3');
write('src/price.ts', 'price 4');
const c4 = commit('c4');
git('checkout', '-q', '-b', 'feature', c3);
write('src/feature.ts', 'f1');
commit('f1');
write('src/feature.ts', 'f2');
commit('f2');

const maps = path.join(repo, '.niddy', 'maps');
const saveMap = (sha: string) =>
  writeMap(
    path.join(maps, `${sha}.json.gz`),
    buildMap([], { commit: sha, dirty: false, repository: null, run: 'snapshot', collectorVersion: '0.0.0', lockfile: null, build: null }),
  );
beforeEach(() => fs.rmSync(maps, { recursive: true, force: true }));

describe('findMapForBase', () => {
  test("a map at the merge base is used as it is, with nothing added to the diff", () => {
    saveMap(c1);
    saveMap(c3);
    const found = findMapForBase('main', { cwd: repo });
    assert.equal(found.found, true);
    assert.ok(found.found);
    assert.equal(found.mergeBase, c3);
    assert.equal(found.mapCommit, c3);
    assert.equal(found.map.meta.commit, c3);
    assert.equal(found.commitsBack, 0);
    assert.deepEqual(paths(found), []);
  });

  test('a map two commits back is used, with every file changed since added, renames under both names', () => {
    saveMap(c1);
    const found = findMapForBase('main', { cwd: repo });
    assert.ok(found.found);
    assert.equal(found.mergeBase, c3);
    assert.equal(found.mapCommit, c1);
    assert.equal(found.commitsBack, 2);
    assert.deepEqual(paths(found), ['src/added.ts', 'src/cart.ts', 'src/gone.ts', 'src/new-name.ts', 'src/old-name.ts']);
  });

  test('with no map, says why, so selection runs everything', () => {
    const found = findMapForBase('main', { cwd: repo });
    assert.equal(found.found, false);
    assert.ok(!found.found);
    assert.equal(found.mergeBase, c3);
    assert.match(found.reason, new RegExp(`No readable map in \\.niddy/maps for any commit up to the merge base ${c3.slice(0, 12)}`));
  });

  test("ignores a map from main's later commits and from the pull request's own", () => {
    saveMap(c4);
    saveMap(git('rev-parse', 'HEAD'));
    assert.equal(findMapForBase('main', { cwd: repo }).found, false);
  });

  test("skips a map it can't read and falls back to an older one, saying so", () => {
    saveMap(c1);
    fs.writeFileSync(path.join(maps, `${c3}.json.gz`), zlib.gzipSync('{"schema": 1}'));
    const found = findMapForBase('main', { cwd: repo });
    assert.ok(found.found);
    assert.equal(found.mapCommit, c1);
    assert.equal(found.skipped.length, 1);
    assert.match(found.skipped[0], /schema 1/);
  });

  test('looks back only as far as maxCommits', () => {
    saveMap(c1);
    const found = findMapForBase('main', { cwd: repo, maxCommits: 2 });
    assert.ok(!found.found);
    assert.match(found.reason, /the 2 commits up to the merge base/);
    assert.equal(findMapForBase('main', { cwd: repo, maxCommits: 3 }).found, true);
  });

  test('reads maps from another folder', () => {
    writeMap(
      path.join(repo, '.niddy', 'ci', 'maps', `${c2}.json.gz`),
      buildMap([], { commit: c2, dirty: false, repository: null, run: 'snapshot', collectorVersion: '0.0.0', lockfile: null, build: null }),
    );
    try {
      const found = findMapForBase('main', { cwd: repo, dir: '.niddy/ci' });
      assert.ok(found.found);
      assert.equal(found.mapCommit, c2);
      assert.deepEqual(paths(found), ['src/added.ts', 'src/gone.ts']);
    } finally {
      fs.rmSync(path.join(repo, '.niddy', 'ci'), { recursive: true, force: true });
    }
  });

  test('from a project inside the repo, files changed since the map are relative to the project, as in the map', () => {
    const project = path.join(repo, 'src');
    writeMap(
      path.join(project, '.niddy', 'maps', `${c1}.json.gz`),
      buildMap([], { commit: c1, dirty: false, repository: null, run: 'snapshot', collectorVersion: '0.0.0', lockfile: null, build: null }),
    );
    try {
      const found = findMapForBase('main', { cwd: project });
      assert.ok(found.found);
      assert.deepEqual(paths(found), ['added.ts', 'cart.ts', 'gone.ts', 'new-name.ts', 'old-name.ts']);
    } finally {
      fs.rmSync(path.join(project, '.niddy'), { recursive: true, force: true });
    }
  });

  test('an unknown base branch is an error that says to fetch it', () => {
    assert.throws(() => findMapForBase('origin/main', { cwd: repo }), (e) => e instanceof FindMapError && /isn't a branch or commit here/.test(e.message));
  });

  test('a shallow clone without the merge base is an error that says to fetch more history', () => {
    const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-find-map-shallow-'));
    try {
      execFileSync('git', ['clone', '-q', '--depth', '1', '--no-single-branch', '--branch', 'feature', `file://${repo}`, clone]);
      assert.throws(() => findMapForBase('origin/main', { cwd: clone }), (e) => e instanceof FindMapError && /shallow clone.*fetch-depth: 0/.test(e.message));
    } finally {
      fs.rmSync(clone, { recursive: true, force: true });
    }
  });
});
