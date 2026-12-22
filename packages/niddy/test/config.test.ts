// Unit tests for niddy.config.ts: loading it over the defaults, refusing mistakes, and the globs.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultDocs, defaults, globToRegExp, loadConfig, matchesAny } from '../src/config.ts';

const repoModules = fileURLToPath(new URL('../../../node_modules', import.meta.url));
const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A project folder holding `files`, with the repo's node_modules linked so 'niddy/config' resolves. */
function project(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-config-'));
  dirs.push(dir);
  fs.symlinkSync(repoModules, path.join(dir, 'node_modules'), 'dir');
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

describe('loadConfig', () => {
  test('gives the defaults when there is no config file', async () => {
    assert.deepEqual(await loadConfig(project({})), { alwaysRunTags: ['@smoke'], docs: [...defaultDocs], runEverything: [], mode: 'shadow', auditShare: 0.1, file: null });
  });

  test('reads niddy.config.ts, typed with defineConfig from niddy/config, over the defaults', async () => {
    const dir = project({
      'niddy.config.ts': `import { defaultDocs, defineConfig } from 'niddy/config';
const tags: string[] = ['@smoke', '@critical'];
export default defineConfig({ alwaysRunTags: tags, docs: [...defaultDocs, 'handbook/**'] });
`,
    });
    const config = await loadConfig(dir);
    assert.deepEqual(config.alwaysRunTags, ['@smoke', '@critical']);
    assert.deepEqual(config.docs, [...defaultDocs, 'handbook/**']);
    assert.equal(config.file, path.join(dir, 'niddy.config.ts'));
  });

  test('keeps the default for any setting the file leaves out, and reads a file named with --config', async () => {
    const dir = project({ 'selection.mjs': 'export default { docs: [] };' });
    assert.deepEqual(await loadConfig(dir, 'selection.mjs'), { alwaysRunTags: ['@smoke'], docs: [], runEverything: [], mode: 'shadow', auditShare: 0.1, file: path.join(dir, 'selection.mjs') });
    const selective = project({ 'niddy.config.mjs': "export default { mode: 'selective', auditShare: 0.25 };" });
    assert.deepEqual([(await loadConfig(selective)).mode, (await loadConfig(selective)).auditShare], ['selective', 0.25]);
    await assert.rejects(loadConfig(dir, 'missing.mjs'), /No config file at/);
  });

  for (const [what, body, error] of [
    ['a misspelled setting', '{ alwaysRunTag: ["@smoke"] }', /unknown setting "alwaysRunTag"\. niddy knows: alwaysRunTags, docs, runEverything, mode, auditShare\./],
    ['a mode niddy doesn\'t have', '{ mode: "selected" }', /mode must be 'shadow' or 'selective', not "selected"/],
    ['an audit share outside 0 to 1', '{ auditShare: 10 }', /auditShare must be a number from 0 to 1, such as 0\.1 for 10% of pull requests, not 10/],
    ['a setting that is not a list of strings', '{ docs: "docs/**" }', /docs must be a list of strings/],
    ['a tag without @', '{ alwaysRunTags: ["smoke"] }', /"smoke" must start with @/],
    ['no default export', 'export const docs = [];', /the default export must be an object/],
  ] as const) {
    test(`refuses ${what}`, async () => {
      const dir = project({ 'niddy.config.mjs': body.startsWith('export') ? body : `export default ${body};` });
      await assert.rejects(loadConfig(dir), (e: Error) => e.message.startsWith('niddy.config.mjs: ') && error.test(e.message));
    });
  }

  test("the defaults can't be changed through what loadConfig returns", async () => {
    (await loadConfig(project({}))).docs.push('src/**');
    assert.deepEqual(defaults.docs, [...defaultDocs]);
  });
});

describe('globs', () => {
  test('* stays in one folder, ** crosses folders, {a,b} is either', () => {
    assert.ok(globToRegExp('src/*.ts').test('src/cart.ts'));
    assert.ok(!globToRegExp('src/*.ts').test('src/lib/cart.ts'));
    assert.ok(globToRegExp('src/**/*.ts').test('src/cart.ts'));
    assert.ok(globToRegExp('src/**/*.ts').test('src/lib/deep/cart.ts'));
    assert.ok(globToRegExp('docs/**').test('docs/a/b.png'));
    assert.ok(globToRegExp('*.{md,mdx}').test('page.mdx'));
    assert.ok(!globToRegExp('*.{md,mdx}').test('page.mdxx'));
    assert.ok(globToRegExp('file?.txt').test('file1.txt'));
    assert.ok(!globToRegExp('a.b').test('axb'), 'dots are literal');
  });

  test('the default docs globs take READMEs, licences, changelogs and docs/, but not Markdown an app may read', () => {
    for (const file of ['README.md', 'apps/shop/README.md', 'LICENSE', 'CHANGELOG.md', 'packages/ui/CONTRIBUTING.md', 'docs/setup/guide.md', 'docs/diagram.png', '.github/PULL_REQUEST_TEMPLATE.md']) {
      assert.ok(matchesAny(file, defaultDocs), file);
    }
    for (const file of ['src/content/post.md', 'apps/shop/content/faq.md', '.github/workflows/ci.yml', 'src/README.tsx', 'READMEs/x.ts']) {
      assert.ok(!matchesAny(file, defaultDocs), file);
    }
  });
});
