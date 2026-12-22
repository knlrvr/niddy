// Unit tests for the lockfile hash and the build fingerprint, on small hand-made projects.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLockfile, fingerprintBuild, hashLockfile } from '../src/fingerprint.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A repo with a root lockfile and a Vite app in apps/web, with vite installed at the root. */
function project() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-fingerprint-'));
  dirs.push(repo);
  const app = path.join(repo, 'apps', 'web');
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  write('package-lock.json', '{"packages":{"node_modules/vite":{"version":"7.0.0"}}}\n');
  write('tsconfig.base.json', '{"compilerOptions":{"target":"ES2022"}}\n');
  write('node_modules/vite/package.json', '{"name":"vite","version":"7.0.0"}');
  write('apps/web/package.json', JSON.stringify({ scripts: { build: 'vite build', test: 'playwright test' }, devDependencies: { vite: '^7.0.0' } }));
  write('apps/web/vite.config.ts', 'export default { build: { sourcemap: true } };\n');
  write('apps/web/tsconfig.json', '{ "extends": "../../tsconfig.base.json" }\n');
  write('apps/web/playwright.config.ts', 'export default {};\n');
  write('apps/web/src/cart.ts', 'export const total = 1;\n');
  write('apps/web/tests/cart.spec.ts', "test('cart', () => {});\n");
  return { repo, app, write };
}

describe('the lockfile', () => {
  test('is found from the app up to the repo root, and named relative to the app', () => {
    const { repo, app } = project();
    assert.equal(findLockfile(app, repo), path.join(repo, 'package-lock.json'));
    assert.equal(hashLockfile(app, repo)?.path, '../../package-lock.json');
  });

  test('is not looked for above the repo root', () => {
    const { repo, app } = project();
    fs.renameSync(path.join(repo, 'package-lock.json'), path.join(repo, '..', `${path.basename(repo)}-lock-elsewhere.json`));
    dirs.push(path.join(repo, '..', `${path.basename(repo)}-lock-elsewhere.json`));
    assert.equal(hashLockfile(app, repo), null);
  });

  test('changes its hash when a dependency changes, and not for a Windows line ending', () => {
    const { repo, app, write } = project();
    const before = hashLockfile(app, repo)!.hash;
    write('package-lock.json', '{"packages":{"node_modules/vite":{"version":"7.0.0"}}}\r\n');
    assert.equal(hashLockfile(app, repo)!.hash, before);
    write('package-lock.json', '{"packages":{"node_modules/vite":{"version":"7.1.0"}}}\n');
    assert.notEqual(hashLockfile(app, repo)!.hash, before);
  });
});

describe('the build fingerprint', () => {
  test("lists the bundler's version, the build script, the config files and the tsconfig they extend", () => {
    const { app } = project();
    assert.deepEqual(Object.keys(fingerprintBuild(app).inputs), [
      'bundler:vite',
      'file:../../tsconfig.base.json',
      'file:tsconfig.json',
      'file:vite.config.ts',
      'package.json#scripts.build',
    ]);
    assert.equal(fingerprintBuild(app).inputs['bundler:vite'], '7.0.0');
  });

  test("doesn't change when app source, a test, the test config or another script changes", () => {
    const { app, write } = project();
    const before = fingerprintBuild(app).fingerprint;
    write('apps/web/src/cart.ts', 'export const total = 2;\n');
    write('apps/web/src/new-file.ts', 'export {};\n');
    write('apps/web/tests/cart.spec.ts', "test('cart, renamed', () => {});\n");
    write('apps/web/playwright.config.ts', 'export default { retries: 2 };\n');
    write('apps/web/package.json', JSON.stringify({ scripts: { build: 'vite build', test: 'playwright test --headed' }, devDependencies: { vite: '^7.0.0' } }));
    assert.equal(fingerprintBuild(app).fingerprint, before);
  });

  for (const [change, edit] of [
    ['a build option in the bundler config', (w: (f: string, t: string) => void) => w('apps/web/vite.config.ts', 'export default { build: { sourcemap: true, minify: false } };\n')],
    ['the build script', (w: (f: string, t: string) => void) => w('apps/web/package.json', JSON.stringify({ scripts: { build: 'vite build --mode staging' }, devDependencies: { vite: '^7.0.0' } }))],
    ['the bundler version', (w: (f: string, t: string) => void) => w('node_modules/vite/package.json', '{"name":"vite","version":"7.1.0"}')],
    ['a tsconfig the app extends', (w: (f: string, t: string) => void) => w('tsconfig.base.json', '{"compilerOptions":{"target":"ES2020"}}\n')],
    ['a new config file', (w: (f: string, t: string) => void) => w('apps/web/postcss.config.js', 'export default {};\n')],
  ] as const) {
    test(`changes when ${change} changes`, () => {
      const { app, write } = project();
      const before = fingerprintBuild(app).fingerprint;
      edit(write);
      assert.notEqual(fingerprintBuild(app).fingerprint, before);
    });
  }

  test('takes in named files and environment variables, keeping only hashes of their values', () => {
    const { app, write } = project();
    write('apps/web/.env.production', 'API_URL=https://api.example.com\n');
    const options = { files: ['.env.production', '.env.missing'], env: ['VITE_FLAGS', 'UNSET_VAR'] };
    const a = fingerprintBuild(app, { ...options, environ: { VITE_FLAGS: 'beta' } });
    assert.equal(a.inputs['file:.env.missing'], 'missing');
    assert.equal(a.inputs['env:UNSET_VAR'], 'unset');
    assert.ok(!JSON.stringify(a).includes('beta') && !JSON.stringify(a).includes('api.example.com'));

    assert.notEqual(fingerprintBuild(app, { ...options, environ: { VITE_FLAGS: 'stable' } }).fingerprint, a.fingerprint);
    write('apps/web/.env.production', 'API_URL=https://staging.example.com\n');
    assert.notEqual(fingerprintBuild(app, { ...options, environ: { VITE_FLAGS: 'beta' } }).fingerprint, a.fingerprint);
  });
});
