// Unit tests for the import scan: finding specifiers, resolving them, and scanning a project.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImportGraph, scanImports, specifiers } from '../src/imports.ts';

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('specifiers', () => {
  test('finds static, type-only, side-effect, re-export, dynamic, require and CSS imports', () => {
    const text = `import React from 'react';
import { a, b as c } from './a';
import type { Money } from '../lib/money';
import './styles.module.css';
import * as all from "./all";
export * from './re-export';
export { x } from './named-export';
export type { T } from './types';
const lazy = await import('./lazy');
const old = require('./old');
@import url('./theme.css');
@import "./tokens.css";
`;
    assert.deepEqual(specifiers(text).sort(), [
      '../lib/money',
      './a',
      './all',
      './lazy',
      './named-export',
      './old',
      './re-export',
      './styles.module.css',
      './theme.css',
      './tokens.css',
      './types',
      'react',
    ]);
  });

  test('ignores imports in comments, but not a URL in a string', () => {
    const text = `// import x from './commented';
/* import y from './block'; */
const url = 'https://example.com'; import z from './real';`;
    assert.deepEqual(specifiers(text), ['./real']);
  });
});

describe('ImportGraph', () => {
  const graph = (files: Record<string, string>, aliases = [] as { pattern: string; targets: string[] }[]) =>
    new ImportGraph(new Map(Object.entries(files)), aliases);

  test('resolves extensions, index files, .js written for .ts, and CSS', () => {
    const g = graph({
      'src/app.tsx': "import { total } from './lib/money'; import Cart from './cart'; import './app.module.css'; import { tax } from './lib/tax.js';",
      'src/lib/money.ts': '',
      'src/lib/tax.ts': '',
      'src/cart/index.tsx': '',
      'src/app.module.css': '',
    });
    for (const file of ['src/lib/money.ts', 'src/lib/tax.ts', 'src/cart/index.tsx', 'src/app.module.css']) assert.deepEqual(g.importersOf(file), ['src/app.tsx'], file);
  });

  test('resolves JSON imports, and reads nothing out of JSON itself', () => {
    const g = graph({
      'tests/helpers.ts': "import products from './fixtures/products.json' with { type: 'json' };",
      'tests/fixtures/products.json': '{ "note": "import x from \'./helpers\'" }',
    });
    assert.deepEqual(g.importersOf('tests/fixtures/products.json'), ['tests/helpers.ts']);
    assert.deepEqual(g.importersOf('tests/helpers.ts'), []);
  });

  test('resolves tsconfig paths, and skips packages and files that are not there', () => {
    const g = graph(
      { 'src/app/page.tsx': "import { Button } from '@/components/button'; import x from 'react'; import y from './missing';", 'src/components/button.tsx': '' },
      [{ pattern: '@/*', targets: ['src/*'] }],
    );
    assert.deepEqual(g.importersOf('src/components/button.tsx'), ['src/app/page.tsx']);
    assert.deepEqual(g.importersOf('react'), []);
  });

  test('lists every importer once, sorted', () => {
    const g = graph({ 'b.ts': "import './x'; import './x.ts';", 'a.ts': "import './x';", 'x.ts': '' });
    assert.deepEqual(g.importersOf('x.ts'), ['a.ts', 'b.ts']);
  });
});

describe('scanImports', () => {
  test("scans the files git knows in the project, untracked ones too, but not ignored ones, with the project's tsconfig paths", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-imports-'));
    dirs.push(repo);
    const app = path.join(repo, 'apps', 'web');
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
      fs.writeFileSync(path.join(app, file), text);
    };
    execFileSync('git', ['init', '-q'], { cwd: repo });
    write('.gitignore', 'dist/\n');
    write('tsconfig.json', '{\n  // comment\n  "compilerOptions": { "paths": { "~/*": ["./src/*"], }, },\n}\n');
    write('src/lib/coupon.ts', 'export const coupon = 1;');
    write('src/cart.tsx', "import { coupon } from '~/lib/coupon';");
    write('dist/bundle.js', "import './src/lib/coupon';");
    execFileSync('git', ['add', 'src/lib/coupon.ts'], { cwd: app });
    write('src/untracked.ts', "import './lib/coupon';");

    const g = scanImports(app);
    assert.deepEqual(g.importersOf('src/lib/coupon.ts'), ['src/cart.tsx', 'src/untracked.ts']);
    assert.ok(!g.files.has('dist/bundle.js'));
  });
});
