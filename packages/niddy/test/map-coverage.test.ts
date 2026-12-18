// Unit tests for CoverageMapper, on small hand-built bundles.
//
// Each fixture bundle puts one source file per line, with a source map that maps the start of
// that line to the file. The V8 ranges are written by hand over that code, so the expected
// answer can be read straight off the fixture.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SourceMapGenerator } from 'source-map-js';
import { CoverageMapper, type FileSets, type FunctionCoverage, type Range, type ScriptCoverage } from '../src/map-coverage.ts';

const ORIGIN = 'http://localhost:4173';
const roots: string[] = [];
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

function projectRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-mapper-'));
  roots.push(root);
  return root;
}

type Line = { code: string; source: string };

/** Writes <root>/dist<urlPath> and, unless withMap is false, its .map. Returns the script URL and code. */
function writeBundle(root: string, urlPath: string, lines: Line[], { withMap = true } = {}) {
  const file = path.join(root, 'dist', decodeURIComponent(urlPath));
  const code = lines.map((l) => l.code).join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
  if (withMap) {
    const gen = new SourceMapGenerator({ file: path.basename(file) });
    lines.forEach((l, i) => {
      gen.addMapping({
        generated: { line: i + 1, column: 0 },
        original: { line: 1, column: 0 },
        // Bundlers write sources relative to the map file, as Vite does.
        source: path.relative(path.dirname(file), path.join(root, l.source)).split(path.sep).join('/'),
      });
    });
    fs.writeFileSync(`${file}.map`, gen.toString());
  }
  return { url: `${ORIGIN}${urlPath}`, code };
}

/** The range covering `snippet` (its first occurrence) in `code`. */
function span(code: string, snippet: string, count: number): Range {
  const start = code.indexOf(snippet);
  assert.ok(start >= 0, `fixture bug: "${snippet}" not in bundle`);
  return { startOffset: start, endOffset: start + snippet.length, count };
}

/** V8's entry for a script's module top level: unnamed, starting at offset 0, spanning the file. */
function topLevel(code: string, count = 1): FunctionCoverage {
  return { functionName: '', isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: code.length, count }] };
}

function fn(functionName: string, ...ranges: Range[]): FunctionCoverage {
  return { functionName, isBlockCoverage: ranges.length > 1, ranges };
}

function mapOne(root: string, snapshot: ScriptCoverage[], sourcePrefix?: string): FileSets {
  const mapper = new CoverageMapper(path.join(root, 'dist'), root, sourcePrefix);
  const sets = mapper.newFileSets();
  mapper.addSnapshot(snapshot, sets);
  return sets;
}

const sorted = (s: Set<string>) => [...s].sort();

describe('CoverageMapper', () => {
  test('a function that ran marks its file executed; module code that ran marks its file evaluated', () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/app.js', [
      { code: 'const ready = true;', source: 'src/entry.ts' },
      { code: 'function used() { return 1 }', source: 'src/used.ts' },
    ]);
    const sets = mapOne(root, [{ url, functions: [topLevel(code), fn('used', span(code, 'function used() { return 1 }', 1))] }]);

    assert.deepEqual(sorted(sets.executed), ['src/used.ts']);
    assert.deepEqual(sorted(sets.evaluated), ['src/entry.ts']);
    assert.deepEqual(sorted(sets.unmappedScripts), []);
  });

  describe('the innermost range decides the count', () => {
    test('a function that never ran is not touched, though the module code around it ran', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', [
        { code: 'const ready = true;', source: 'src/entry.ts' },
        { code: 'function never() { return 2 }', source: 'src/never.ts' },
      ]);
      const sets = mapOne(root, [{ url, functions: [topLevel(code), fn('never', span(code, 'function never() { return 2 }', 0))] }]);

      assert.deepEqual(sorted(sets.executed), []);
      assert.deepEqual(sorted(sets.evaluated), ['src/entry.ts']);
    });

    test('a branch that never ran is not touched, though the function around it ran', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', [
        { code: 'const ready = true;', source: 'src/entry.ts' },
        { code: 'function outer(flag) {', source: 'src/outer.ts' },
        { code: '  if (flag) { rare(); }', source: 'src/branch.ts' },
        { code: '}', source: 'src/outer.ts' },
      ]);
      const whole = 'function outer(flag) {\n  if (flag) { rare(); }\n}';
      const sets = mapOne(root, [
        { url, functions: [topLevel(code), fn('outer', span(code, whole, 1), span(code, '  if (flag) { rare(); }', 0))] },
      ]);

      assert.deepEqual(sorted(sets.executed), ['src/outer.ts']);
      assert.deepEqual(sorted(sets.evaluated), ['src/entry.ts']);
    });
  });

  test('only the unnamed range at offset 0 is module top level; an anonymous callback that ran is executed', () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/app.js', [
      { code: 'const ready = true;', source: 'src/entry.ts' },
      { code: '(() => { listen(); })', source: 'src/callback.ts' },
    ]);
    const sets = mapOne(root, [{ url, functions: [topLevel(code), fn('', span(code, '(() => { listen(); })', 1))] }]);

    assert.deepEqual(sorted(sets.executed), ['src/callback.ts']);
    assert.deepEqual(sorted(sets.evaluated), ['src/entry.ts']);
  });

  test('a script whose module code never ran touches nothing', () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/app.js', [{ code: 'const ready = true;', source: 'src/entry.ts' }]);
    const sets = mapOne(root, [{ url, functions: [topLevel(code, 0)] }]);

    assert.deepEqual(sorted(sets.executed), []);
    assert.deepEqual(sorted(sets.evaluated), []);
  });

  describe('the sourcePrefix filter', () => {
    const lines: Line[] = [
      { code: 'function app() {}', source: 'src/app.ts' },
      { code: 'function lib() {}', source: 'node_modules/lib/index.js' },
      { code: 'function vendored() {}', source: 'vendor/vendored.ts' },
    ];
    const ranAll = (code: string) => [
      topLevel(code),
      fn('app', span(code, 'function app() {}', 1)),
      fn('lib', span(code, 'function lib() {}', 1)),
      fn('vendored', span(code, 'function vendored() {}', 1)),
    ];

    test('defaults to src/, dropping dependencies and other folders', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', lines);
      const sets = mapOne(root, [{ url, functions: ranAll(code) }]);

      assert.deepEqual(sorted(sets.executed), ['src/app.ts']);
      assert.deepEqual(sorted(sets.evaluated), []);
    });

    test('keeps only files under the configured prefix', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', lines);
      const sets = mapOne(root, [{ url, functions: ranAll(code) }], 'vendor/');

      assert.deepEqual(sorted(sets.executed), ['vendor/vendored.ts']);
    });
  });

  describe('scripts that cannot be mapped', () => {
    test('a script with no source map goes to unmappedScripts', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(
        root,
        '/assets/inline.js',
        [
          { code: 'const ready = true;', source: 'src/entry.ts' },
          { code: 'function x() {}', source: 'src/x.ts' },
        ],
        { withMap: false },
      );
      const sets = mapOne(root, [{ url, functions: [topLevel(code), fn('x', span(code, 'function x() {}', 1))] }]);

      assert.deepEqual(sorted(sets.unmappedScripts), [url]);
      assert.deepEqual(sorted(sets.executed), []);
      assert.deepEqual(sorted(sets.evaluated), []);
    });

    test('a script that is not in the dist folder goes to unmappedScripts', () => {
      const root = projectRoot();
      fs.mkdirSync(path.join(root, 'dist'));
      const url = 'https://cdn.example.com/analytics.js';
      const sets = mapOne(root, [{ url, functions: [{ functionName: '', isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: 10, count: 1 }] }] }]);

      assert.deepEqual(sorted(sets.unmappedScripts), [url]);
    });

    test('scripts without an http(s) URL (eval, extensions) are ignored, not reported', () => {
      const root = projectRoot();
      fs.mkdirSync(path.join(root, 'dist'));
      const range = { startOffset: 0, endOffset: 10, count: 1 };
      const sets = mapOne(root, [
        { url: '', functions: [{ functionName: '', isBlockCoverage: false, ranges: [range] }] },
        { url: 'chrome-extension://abc/content.js', functions: [{ functionName: '', isBlockCoverage: false, ranges: [range] }] },
      ]);

      assert.deepEqual(sorted(sets.unmappedScripts), []);
    });
  });

  test('a percent-encoded URL path finds its file on disk', () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/my%20chunk.js', [
      { code: 'const ready = true;', source: 'src/entry.ts' },
      { code: 'function x() {}', source: 'src/x.ts' },
    ]);
    const sets = mapOne(root, [{ url, functions: [topLevel(code), fn('x', span(code, 'function x() {}', 1))] }]);

    assert.deepEqual(sorted(sets.executed), ['src/x.ts']);
    assert.deepEqual(sorted(sets.unmappedScripts), []);
  });

  test('snapshots added to the same sets are unioned', () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/app.js', [
      { code: 'function first() {}', source: 'src/first.ts' },
      { code: 'function second() {}', source: 'src/second.ts' },
    ]);
    const mapper = new CoverageMapper(path.join(root, 'dist'), root);
    const sets = mapper.newFileSets();
    // takePreciseCoverage returns deltas: each snapshot only counts what ran since the last one.
    mapper.addSnapshot([{ url, functions: [topLevel(code), fn('first', span(code, 'function first() {}', 1)), fn('second', span(code, 'function second() {}', 0))] }], sets);
    mapper.addSnapshot([{ url, functions: [topLevel(code, 0), fn('first', span(code, 'function first() {}', 0)), fn('second', span(code, 'function second() {}', 1))] }], sets);

    assert.deepEqual(sorted(sets.executed), ['src/first.ts', 'src/second.ts']);
  });
});
