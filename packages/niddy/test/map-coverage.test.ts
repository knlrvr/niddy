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
import { CoverageMapper, loadsOtherScripts, type FileSets, type FunctionCoverage, type Range, type ScriptCoverage } from '../src/map-coverage.ts';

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

  describe('big scripts, whose mappings and ranges are walked once, in order', () => {
    /** A script of `length` characters on one line, mapping each offset in `at` to a file of its own. */
    function writeLine(root: string, length: number, at: number[], extra: { line: number; source: string }[] = []) {
      const file = path.join(root, 'dist', 'app.js');
      const gen = new SourceMapGenerator({ file: 'app.js' });
      const add = (line: number, column: number, source: string) =>
        gen.addMapping({ generated: { line, column }, original: { line: 1, column: 0 }, source: `../${source}` });
      for (const offset of at) add(1, offset, `src/${offset}.ts`);
      for (const { line, source } of extra) add(line, 0, source);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'x'.repeat(length));
      fs.writeFileSync(`${file}.map`, gen.toString());
      return `${ORIGIN}/app.js`;
    }

    test('the answer is the one comparing every mapping with every range gives', () => {
      // A small generator with a fixed seed, so a failure can be run again.
      let seed = 1;
      const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
      for (let round = 0; round < 200; round++) {
        const length = 60;
        const functions: FunctionCoverage[] = [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: length, count: random(4) }] }];
        // Ranges that nest, as V8's do, some of them sharing an edge or a whole range.
        const fill = (from: number, to: number, depth: number) => {
          for (let start = from + random(4); start < to && depth < 5; ) {
            const end = Math.min(to, start + 1 + random(to - from));
            const range = { startOffset: start, endOffset: end, count: random(3) };
            if (random(2)) functions.push(fn(`f${start}`, range));
            else functions[random(functions.length)].ranges.push(range);
            fill(start, end, depth + 1);
            start = end + random(3);
          }
        };
        fill(0, length, 0);
        // V8 lists the script first, then its functions in no order the mapper relies on.
        functions.push(...functions.splice(1).sort(() => random(3) - 1));

        const executed: string[] = [];
        const evaluated: string[] = [];
        const offsets = Array.from({ length }, (_, i) => i);
        for (const offset of offsets) {
          const around = functions
            .flatMap((f) => f.ranges.map((r) => ({ ...r, topLevel: f.functionName === '', size: r.endOffset - r.startOffset })))
            .filter((r) => r.startOffset <= offset && offset < r.endOffset);
          const innermost = around.reduce((best, r) => (r.size < best.size ? r : best));
          if (innermost.count) (innermost.topLevel ? evaluated : executed).push(`src/${offset}.ts`);
        }
        const root = projectRoot();
        const sets = mapOne(root, [{ url: writeLine(root, length, offsets), functions }]);
        assert.deepEqual(sorted(sets.executed), executed.sort(), `round ${round}`);
        assert.deepEqual(sorted(sets.evaluated), evaluated.sort(), `round ${round}`);
      }
    });

    test("a mapping past the end of the script, from a map that doesn't match it, hides nothing", () => {
      const root = projectRoot();
      const url = writeLine(root, 20, [0, 10], [{ line: 9, source: 'src/gone.ts' }]);
      const sets = mapOne(root, [
        { url, functions: [topLevel('x'.repeat(20)), fn('f', { startOffset: 10, endOffset: 20, count: 1 })] },
      ]);

      assert.deepEqual(sorted(sets.executed), ['src/10.ts']);
      assert.deepEqual(sorted(sets.evaluated), ['src/0.ts']);
    });

    test('100,000 mappings and 50,000 functions are mapped in well under 2 seconds', () => {
      const root = projectRoot();
      const offsets = Array.from({ length: 100_000 }, (_, i) => i * 2);
      const functions = Array.from({ length: 50_000 }, (_, i) => fn(`f${i}`, { startOffset: i * 4, endOffset: i * 4 + 4, count: i % 2 }));
      const url = writeLine(root, 200_000, offsets);
      const mapper = new CoverageMapper(path.join(root, 'dist'), root);
      // Reads the source map, which isn't what's timed.
      mapper.addWhole(url, mapper.newFileSets());
      const sets = mapper.newFileSets();
      const start = performance.now();
      mapper.addSnapshot([{ url, functions: [topLevel('x'.repeat(200_000)), ...functions] }], sets);
      const ms = performance.now() - start;

      assert.equal(sets.executed.size, 50_000);
      assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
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

    test('a chunk with no project source says nothing about how maps are written', () => {
      const root = projectRoot();
      const app = writeBundle(root, '/assets/app.js', lines);
      const lib = writeBundle(root, '/assets/lib.js', [{ code: 'function lib() {}', source: 'node_modules/lib/index.js' }]);
      const sets = mapOne(root, [
        { url: app.url, functions: [topLevel(app.code)] },
        { url: lib.url, functions: [topLevel(lib.code)] },
      ]);

      assert.deepEqual(sorted(sets.sourceMaps), ['beside relative']);
    });
  });

  // For a worker's script, whose coverage can be lost or leave startup code out.
  test('addWhole() counts every project file in a script, and canLoadMore() says if there can be others', () => {
    const root = projectRoot();
    const lib = { code: 'var l = 1;', source: 'node_modules/lib/index.js' };
    const whole = (name: string, lines: Line[], options?: { withMap: boolean }) => {
      const { url } = writeBundle(root, `/assets/${name}.js`, lines, options);
      const mapper = new CoverageMapper(path.join(root, 'dist'), root);
      const sets = mapper.newFileSets();
      mapper.addWhole(url, sets);
      return { files: sorted(sets.evaluated), more: mapper.canLoadMore(url), unmapped: sets.unmappedScripts.size };
    };
    const a = { code: 'function a() {}', source: 'src/a.ts' };
    const b = { code: 'function b() {}', source: 'src/b.ts' };
    assert.deepEqual(whole('app', [a, lib, b]), { files: ['src/a.ts', 'src/b.ts'], more: false, unmapped: 0 });
    assert.deepEqual(whole('lazy', [a, { code: 'import("./more.js")', source: 'src/b.ts' }]), { files: ['src/a.ts', 'src/b.ts'], more: true, unmapped: 0 });
    assert.deepEqual(whole('lib', [{ ...lib, code: 'import("./more.js")' }]), { files: [], more: false, unmapped: 0 }, 'a library');
    assert.deepEqual(whole('bare', [a], { withMap: false }), { files: [], more: false, unmapped: 1 });
  });

  test('loadsOtherScripts() finds imports and importScripts, not a check for importScripts', () => {
    for (const code of ['import("./x.js")', 'await import(/* webpackIgnore: true */ u)', 'import /* x */ ("./x.js")', 'import"./x.js";', "import{a}from'./x.js';", 'import * as x from "./x.js"', 'import x from "./x.js"', 'export{a}from"./x.js"', 'importScripts("x.js")', 'self.importScripts.apply(self,u)']) {
      assert.equal(loadsOtherScripts(code), true, code);
    }
    for (const code of ['var w=typeof importScripts=="function"', 'const u=import.meta.url', 'var important=1;reimport(2)', 'Array.from([1])']) {
      assert.equal(loadsOtherScripts(code), false, code);
    }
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

  test("a script written in a page's HTML, whose URL is the page's own, is unmapped", () => {
    const root = projectRoot();
    const { url, code } = writeBundle(root, '/assets/app.js', [
      { code: 'const ready = true;', source: 'src/entry.ts' },
      { code: 'function app(){go()}', source: 'src/app.ts' },
    ]);
    fs.writeFileSync(path.join(root, 'dist/index.html'), '<script>hello()</script>');
    fs.mkdirSync(path.join(root, 'dist/help'));
    fs.writeFileSync(path.join(root, 'dist/about.html'), '<script>hello()</script>');
    // `/` and `/help/` are folders in the build, /about.html is a file, and /cart is a client-side route.
    const pages = ['/', '/help/', '/about.html', '/cart'].map((p) => `${ORIGIN}${p}`);
    const sets = mapOne(root, [
      ...pages.map((page) => ({ url: page, functions: [topLevel('hello()')] })),
      { url, functions: [topLevel(code), fn('app', span(code, 'function app(){go()}', 1))] },
    ]);
    assert.deepEqual(sorted(sets.unmappedScripts), [...pages].sort());
    assert.deepEqual(sorted(sets.executed), ['src/app.ts'], 'the page\'s other scripts are still mapped');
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
  // One mapper serves every test in a worker, and the app can be rebuilt while the worker is alive.
  describe('a mapper kept across tests', () => {
    function evaluated(mapper: CoverageMapper, url: string, code: string) {
      const sets = mapper.newFileSets();
      mapper.addSnapshot([{ url, functions: [topLevel(code)] }], sets);
      return { files: sorted(sets.evaluated), unmapped: sorted(sets.unmappedScripts) };
    }

    test('reads an unchanged map once', (t) => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', [{ code: 'var a = 1;', source: 'src/a.ts' }]);
      const mapper = new CoverageMapper(path.join(root, 'dist'), root);
      const read = t.mock.method(fs, 'readFileSync');
      assert.deepEqual(evaluated(mapper, url, code).files, ['src/a.ts']);
      assert.equal(read.mock.callCount(), 2, 'the bundle and its map');
      assert.deepEqual(evaluated(mapper, url, code).files, ['src/a.ts']);
      assert.equal(read.mock.callCount(), 2, 'nothing read again');
    });

    test('reads a map again when only the map changed', () => {
      const root = projectRoot();
      const { url, code } = writeBundle(root, '/assets/app.js', [{ code: 'var a = 1;', source: 'src/a.ts' }]);
      const mapper = new CoverageMapper(path.join(root, 'dist'), root);
      assert.deepEqual(evaluated(mapper, url, code).files, ['src/a.ts']);

      // Same code and a map of the same size; only the modification time tells them apart.
      const mapFile = path.join(root, 'dist', 'assets', 'app.js.map');
      fs.writeFileSync(mapFile, fs.readFileSync(mapFile, 'utf8').replace('src/a.ts', 'src/b.ts'));
      fs.utimesSync(mapFile, new Date(), new Date(Date.now() + 5000));
      assert.deepEqual(evaluated(mapper, url, code).files, ['src/b.ts']);
    });

    test('finds a map that was missing the first time', () => {
      const root = projectRoot();
      const lines = [{ code: 'var a = 1;', source: 'src/a.ts' }];
      const { url, code } = writeBundle(root, '/assets/app.js', lines, { withMap: false });
      const mapper = new CoverageMapper(path.join(root, 'dist'), root);
      assert.deepEqual(evaluated(mapper, url, code), { files: [], unmapped: [url] });

      writeBundle(root, '/assets/app.js', lines);
      assert.deepEqual(evaluated(mapper, url, code), { files: ['src/a.ts'], unmapped: [] });
    });
  });

  // Next.js serves .next/static/... at /_next/static/..., names each chunk's map apart from the
  // chunk, and writes sources as Turbopack URLs rooted at the monorepo, not at the app.
  describe('finding a bundle and its sources', () => {
    /** Writes <root>/<diskPath> with a map whose sources are written as given, linked as `link` says. */
    function writeRaw(
      root: string,
      diskPath: string,
      lines: { code: string; source: string }[],
      link: { mapName: string } | 'inline' | 'none',
    ) {
      const file = path.join(root, diskPath);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const gen = new SourceMapGenerator({ file: path.basename(file) });
      lines.forEach((l, i) => gen.addMapping({ generated: { line: i + 1, column: 0 }, original: { line: 1, column: 0 }, source: l.source }));
      let code = lines.map((l) => l.code).join('\n');
      if (link === 'inline') {
        code += `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(gen.toString()).toString('base64')}`;
      } else if (link === 'none') {
        fs.writeFileSync(`${file}.map`, gen.toString());
      } else {
        code += `\n//# sourceMappingURL=${link.mapName}`;
        fs.writeFileSync(path.join(path.dirname(file), link.mapName), gen.toString());
      }
      fs.writeFileSync(file, code);
      return code;
    }

    function touched(appRoot: string, distDir: string, publicPath: string, url: string, code: string) {
      const mapper = new CoverageMapper(path.join(appRoot, distDir), appRoot, 'src/', publicPath);
      const sets = mapper.newFileSets();
      mapper.addSnapshot([{ url, functions: [topLevel(code)] }], sets);
      return { evaluated: sorted(sets.evaluated), unmapped: sorted(sets.unmappedScripts), sourceMaps: sorted(sets.sourceMaps) };
    }

    test('a Next.js chunk: public path /_next/, a map named by sourceMappingURL, Turbopack sources from the monorepo root', () => {
      const repo = projectRoot();
      const app = path.join(repo, 'apps', 'shop');
      fs.mkdirSync(path.join(app, 'src', 'components'), { recursive: true });
      fs.writeFileSync(path.join(app, 'src', 'components', 'cart.tsx'), '');
      const code = writeRaw(app, '.next/static/chunks/0abc.js', [
        { code: 'var runtime = 1;', source: 'turbopack:///[turbopack]/browser/runtime/base/runtime-base.ts' },
        { code: 'var next = 1;', source: 'turbopack:///[project]/node_modules/next/src/client/app-index.tsx' },
        { code: 'var cart = 1;', source: 'turbopack:///[project]/apps/shop/src/components/cart.tsx' },
      ], { mapName: '9xyz.js.map' });

      const result = touched(app, '.next', '/_next/', `${ORIGIN}/_next/static/chunks/0abc.js`, code);
      assert.deepEqual(result.evaluated, ['src/components/cart.tsx']);
      assert.deepEqual(result.unmapped, []);
      // Only the project's sources describe the map; the runtime's [turbopack] root isn't one.
      assert.deepEqual(result.sourceMaps, ['named turbopack://[project]']);
    });

    test('webpack sources (webpack://_N_E/./src/...) resolve from the app itself', () => {
      const app = projectRoot();
      fs.mkdirSync(path.join(app, 'src'), { recursive: true });
      fs.writeFileSync(path.join(app, 'src', 'page.tsx'), '');
      const code = writeRaw(app, '.next/static/chunks/page.js', [{ code: 'var page = 1;', source: 'webpack://_N_E/./src/page.tsx' }], 'none');

      const result = touched(app, '.next', '/_next/', `${ORIGIN}/_next/static/chunks/page.js`, code);
      assert.deepEqual(result.evaluated, ['src/page.tsx']);
      assert.deepEqual(result.sourceMaps, ['beside webpack://_N_E']);
    });

    test("a Vite 7 worker's sources, written as if the build directory weren't there, are found", () => {
      const app = projectRoot();
      for (const f of ['src/worker.ts', 'src/only-in-worker.ts', 'node_modules/lib/index.js']) {
        fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
        fs.writeFileSync(path.join(app, f), '');
      }
      const lines = [
        { code: 'var w = 1;', source: '../src/worker.ts' },
        { code: 'var o = 1;', source: '../src/only-in-worker.ts' },
        { code: 'var l = 1;', source: '../node_modules/lib/index.js' },
        { code: 'var g = 1;', source: '../src/not-on-disk.ts' },
      ];
      for (const dist of ['dist', 'dist/client']) {
        const code = writeRaw(app, `${dist}/assets/worker.js`, lines, 'none');
        const result = touched(app, dist, '/', `${ORIGIN}/assets/worker.js`, code);
        assert.deepEqual(result.evaluated, ['src/only-in-worker.ts', 'src/worker.ts'], dist);
      }
    });

    test('an inline data: source map is read', () => {
      const app = projectRoot();
      const code = writeRaw(app, 'dist/assets/inline.js', [{ code: 'var a = 1;', source: '../../src/a.ts' }], 'inline');

      const result = touched(app, 'dist', '/', `${ORIGIN}/assets/inline.js`, code);
      assert.deepEqual(result.evaluated, ['src/a.ts']);
      assert.deepEqual(result.sourceMaps, ['inline relative']);
    });

    test('a script outside the public path is unmapped, not looked up elsewhere on disk', () => {
      const app = projectRoot();
      const code = writeRaw(app, '.next/static/chunks/x.js', [{ code: 'var x = 1;', source: '../../../src/x.ts' }], 'none');

      const result = touched(app, '.next', '/_next/', `${ORIGIN}/static/chunks/x.js`, code);
      assert.deepEqual(result.evaluated, []);
      assert.deepEqual(result.unmapped, [`${ORIGIN}/static/chunks/x.js`]);
      assert.deepEqual(result.sourceMaps, []);
    });
  });
});
