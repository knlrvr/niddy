// Unit tests for the Playwright floor: one number, in package.json, that the code checks and the
// docs repeat.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atLeast, minimumPlaywright, playwrightProblem } from '../src/playwright-version.ts';

const repo = new URL('../../../', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, repo), 'utf8');

/** A project folder with @playwright/test at `version` installed, or none. */
function project(version: string | null): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-pw-'));
  if (version) {
    fs.mkdirSync(path.join(dir, 'node_modules', '@playwright', 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', '@playwright', 'test', 'package.json'), JSON.stringify({ name: '@playwright/test', version }));
  }
  return dir;
}

describe('the Playwright floor', () => {
  test('compares versions by number, not text', () => {
    assert.ok(atLeast('1.61.0', '1.61.0'));
    assert.ok(atLeast('1.66.1', '1.61.0'));
    assert.ok(atLeast('2.0.0', '1.61.0'));
    assert.ok(atLeast('1.100.0', '1.61.0'));
    assert.ok(!atLeast('1.60.0', '1.61.0'));
    assert.ok(!atLeast('1.9.0', '1.61.0'));
    // An alpha of the next release is newer than the floor.
    assert.ok(atLeast('1.62.0-alpha-2026-01-01', '1.61.0'));
  });

  test('comes from the peer dependency range', () => {
    const pkg = JSON.parse(read('packages/niddy/package.json')) as { peerDependencies: Record<string, string> };
    assert.equal(pkg.peerDependencies['@playwright/test'], `>=${minimumPlaywright()}`);
    assert.equal(minimumPlaywright(), '1.61.0');
  });

  test('names an installed Playwright below it, and nothing at or above it or when there is none', () => {
    assert.match(playwrightProblem(project('1.60.0')) ?? '', /^@playwright\/test 1\.60\.0 is installed; niddy needs 1\.61\.0 or later/);
    assert.equal(playwrightProblem(project('1.61.0')), null);
    assert.equal(playwrightProblem(project(null)), null);
  });

  test('the READMEs and the site say the same floor', () => {
    const [major, minor] = minimumPlaywright().split('.');
    const short = `${major}.${minor}`;
    const floors = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]);
    for (const file of ['README.md', 'packages/niddy/README.md']) {
      const text = read(file);
      const badges = floors(text, /playwright-%E2%89%A5(\d+\.\d+)-/g);
      const stated = floors(text, /`@playwright\/test` (\d+\.\d+) or later/g);
      assert.ok(badges.length && stated.length, `${file} states the floor`);
      assert.deepEqual([...new Set([...badges, ...stated])], [short], file);
    }
    const site = floors(read('apps/site/docs.html'), /<code>@playwright\/test<\/code> (\d+\.\d+) or later/g);
    assert.deepEqual(site, [short], 'apps/site/docs.html');
  });
});
