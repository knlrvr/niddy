// Runs `niddy doctor` on small Playwright projects written to a temp folder: one set up right,
// and one broken in every way the doctor checks. Each project links the repo's node_modules, so
// Playwright and niddy resolve as they do in the apps.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importsPlaywrightTest, isNiddyGlobalSetup, listProject } from '../src/doctor.ts';

const cli = fileURLToPath(new URL('../bin/niddy.mjs', import.meta.url));
const repoModules = fileURLToPath(new URL('../../../node_modules', import.meta.url));
const roots: string[] = [];
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

type Project = {
  globalSetup: boolean;
  chromiumArgs: boolean;
  firefox?: boolean;
  sourceMaps: boolean;
  specImport: 'niddy/playwright' | '@playwright/test';
};

function writeProject(p: Project): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-doctor-'));
  roots.push(root);
  fs.symlinkSync(repoModules, path.join(root, 'node_modules'), 'dir');
  fs.writeFileSync(path.join(root, 'package.json'), '{ "type": "module" }');
  fs.writeFileSync(
    path.join(root, 'playwright.config.ts'),
    `import { defineConfig } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';
export default defineConfig({
  testDir: 'tests',
  ${p.globalSetup ? 'globalSetup: niddyGlobalSetup,' : ''}
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ${p.chromiumArgs ? 'niddyChromiumArgs' : '[]'} } } },
    ${p.firefox ? "{ name: 'firefox', use: { browserName: 'firefox' } }," : ''}
  ],
});
`,
  );
  fs.mkdirSync(path.join(root, 'tests'));
  fs.writeFileSync(
    path.join(root, 'tests', 'cart.spec.ts'),
    `import { test, expect } from '${p.specImport}';
test('adds a reel', async () => { expect(1).toBe(1); });
test('shows the total', async () => { expect(1).toBe(1); });
test.skip('not ready yet', async () => {});
`,
  );
  fs.mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true });
  const script = path.join(root, 'dist', 'assets', 'app.js');
  fs.writeFileSync(script, `console.log(1);\n${p.sourceMaps ? '//# sourceMappingURL=app.js.map\n' : ''}`);
  if (p.sourceMaps) fs.writeFileSync(`${script}.map`, '{"version":3,"sources":[],"mappings":""}');
  return root;
}

/** Writes a record for each listed chromium test, except those in `skip`, with `touched` files. */
function writeRecords(root: string, opts: { skip?: string[]; empty?: string[]; incomplete?: string[] } = {}) {
  const dir = path.join(root, '.niddy', 'runs', 'snapshot');
  fs.mkdirSync(dir, { recursive: true });
  for (const t of listProject(root).tests.filter((t) => t.project === 'chromium' && !t.skipped)) {
    if (opts.skip?.includes(t.title)) continue;
    const touched = opts.empty?.includes(t.title) ? [] : ['src/cart.ts'];
    const record = { test: { id: t.id }, incomplete: opts.incomplete?.includes(t.title) ?? false, touched };
    fs.writeFileSync(path.join(dir, `${t.id}.json`), JSON.stringify(record));
  }
}

function doctor(root: string) {
  const r = spawnSync(process.execPath, [cli, 'doctor'], { cwd: root, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe('niddy doctor', () => {
  test('a project set up right, with every test recorded, passes', () => {
    const root = writeProject({ globalSetup: true, chromiumArgs: true, sourceMaps: true, specImport: 'niddy/playwright' });
    writeRecords(root);
    const { code, out } = doctor(root);

    assert.equal(code, 0, out);
    assert.match(out, /✓ No test file imports test from @playwright\/test directly \(1 files\)/);
    assert.match(out, /✓ globalSetup includes niddyGlobalSetup/);
    assert.match(out, /✓ Project "chromium" launches Chromium with niddyChromiumArgs/);
    assert.match(out, /✓ All 1 scripts in dist have source maps/);
    assert.match(out, /✓ 2 of 2 tests recorded/);
    assert.match(out, /1 skipped test\(s\) aren't counted/);
    assert.match(out, /✓ No source code in 2 record\(s\) and 0 map\(s\)/);
  });

  test('a record holding a line of a source file fails the privacy check', () => {
    const root = writeProject({ globalSetup: true, chromiumArgs: true, sourceMaps: true, specImport: 'niddy/playwright' });
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'cart.ts'), 'export const cartTotal = (items: number[]) => items.reduce((a, b) => a + b, 0);\n');
    writeRecords(root);
    const dir = path.join(root, '.niddy', 'runs', 'snapshot');
    const [first] = fs.readdirSync(dir);
    const record = JSON.parse(fs.readFileSync(path.join(dir, first), 'utf8'));
    fs.writeFileSync(path.join(dir, first), JSON.stringify({ ...record, errors: ['export const cartTotal = (items: number[]) => items.reduce((a, b) => a + b, 0);'] }));
    const { code, out } = doctor(root);

    assert.equal(code, 1, out);
    assert.match(out, /✗ Source code found, scanning 2 record\(s\) and 0 map\(s\)/);
    assert.match(out, /errors\[0\] holds a line of src\/cart\.ts:1/);
  });

  test('a broken project gets a ✗ for each problem, and exits 1', () => {
    const root = writeProject({ globalSetup: false, chromiumArgs: false, firefox: true, sourceMaps: false, specImport: '@playwright/test' });
    const { code, out } = doctor(root);

    assert.equal(code, 1, out);
    assert.match(out, /✗ 1 of 1 test files import test from @playwright\/test/);
    assert.match(out, /tests\/cart\.spec\.ts/);
    assert.match(out, /✗ globalSetup doesn't include niddyGlobalSetup/);
    assert.match(out, /✗ Project "chromium" doesn't launch Chromium with niddyChromiumArgs/);
    assert.match(out, /- Project "firefox" runs firefox\. niddy can't record it/);
    assert.match(out, /✗ None of the 1 scripts in dist has a source map/);
    assert.match(out, /✗ No records for run "snapshot"/);
  });

  test('a run with a missing, an empty and an incomplete record counts only the good ones', () => {
    const root = writeProject({ globalSetup: true, chromiumArgs: true, sourceMaps: true, specImport: 'niddy/playwright' });
    writeRecords(root, { empty: ['shows the total'] });
    let { code, out } = doctor(root);
    assert.equal(code, 1, out);
    assert.match(out, /✗ 1 of 2 tests recorded/);
    assert.match(out, /shows the total \[chromium\]: no source files recorded/);
    assert.match(out, /check niddyDistDir and niddyPublicPath/);

    fs.rmSync(path.join(root, '.niddy'), { recursive: true });
    writeRecords(root, { skip: ['adds a reel'], incomplete: ['shows the total'] });
    ({ code, out } = doctor(root));
    assert.equal(code, 1, out);
    assert.match(out, /✗ 0 of 2 tests recorded/);
    assert.match(out, /adds a reel \[chromium\]: no record/);
    assert.match(out, /shows the total \[chromium\]: incomplete/);
  });
});

describe('isNiddyGlobalSetup', () => {
  test("niddy's global setup, from its source or its build, from this copy or another", () => {
    const pkg = fileURLToPath(new URL('..', import.meta.url));
    assert.ok(isNiddyGlobalSetup(path.join(pkg, 'src', 'global-setup.ts')));
    assert.ok(isNiddyGlobalSetup(path.join(pkg, 'dist', 'global-setup.js')));

    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-setup-'));
    try {
      for (const [name, dir] of [['niddy', 'installed'], ['someone-else', 'lookalike']]) {
        fs.mkdirSync(path.join(other, dir, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(other, dir, 'package.json'), JSON.stringify({ name }));
        fs.writeFileSync(path.join(other, dir, 'dist', 'global-setup.js'), '');
      }
      assert.ok(isNiddyGlobalSetup(path.join(other, 'installed', 'dist', 'global-setup.js')));
      // The same name in another package, or another file in niddy's, isn't niddy's setup.
      assert.equal(isNiddyGlobalSetup(path.join(other, 'lookalike', 'dist', 'global-setup.js')), false);
      assert.equal(isNiddyGlobalSetup(path.join(pkg, 'src', 'playwright.ts')), false);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('importsPlaywrightTest', () => {
  test('finds test imported from @playwright/test, renamed or not', () => {
    assert.equal(importsPlaywrightTest(`import { test, expect } from '@playwright/test';`), true);
    assert.equal(importsPlaywrightTest(`import { expect, test as base } from "@playwright/test";`), true);
    assert.equal(importsPlaywrightTest(`import {\n  test,\n} from '@playwright/test';`), true);
  });

  test('ignores expect-only, type-only and niddy imports', () => {
    assert.equal(importsPlaywrightTest(`import { expect } from '@playwright/test';`), false);
    assert.equal(importsPlaywrightTest(`import type { test } from '@playwright/test';`), false);
    assert.equal(importsPlaywrightTest(`import { test, expect } from 'niddy/playwright';`), false);
    assert.equal(importsPlaywrightTest(`import { testInfo } from '@playwright/test';`), false);
  });
});
