// Unit tests for tracing a blob worker's text to the library whose string it came from.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SourceMapConsumer, SourceMapGenerator } from 'source-map-js';
import { findInlined, inlineFromUrl, isLibraryCode } from '../src/inline-workers.ts';

const worker = `// a worker\nconst re = /\\d+\\n/;\tconst s = "it's \\"quoted\\" \`here\` \${1}";\n${'onmessage = (e) => postMessage(e.data + 1);\n'.repeat(6)}`;
const escapeWith = (q: string) =>
  q + worker.replace(/\\/g, '\\\\').replaceAll(q, `\\${q}`).replace(/\$\{/g, q === '`' ? '\\${' : '${').replace(/\n/g, q === '`' ? '\n' : '\\n').replace(/\t/g, '\\t') + q;

describe('findInlined', () => {
  for (const q of ["'", '"', '`']) {
    test(`finds a worker's text written as a string in ${q} quotes`, () => {
      const literal = escapeWith(q);
      assert.equal((0, eval)(literal), worker, 'fixture bug: not the same text');
      const script = `const a=1;${literal};const b=2;`;
      const place = findInlined(worker, script)!;
      assert.ok(place.start >= 11 && place.end <= 11 + literal.length);
      assert.ok(place.end - place.start > literal.length - 10);
    });
  }

  test('finds nothing for other text, for text with something added, or for a short one', () => {
    const script = `const a=${escapeWith('`')};`;
    assert.equal(findInlined(worker.replace('a worker', 'b worker'), script), null);
    assert.equal(findInlined(`${worker};project()`, script), null);
    assert.equal(findInlined('postMessage(1)', 'const a="postMessage(1)"'), null);
  });
});

describe('isLibraryCode', () => {
  const script = 'aaaaaaaaaa\nbbbbbbbbbb\ncccccccccc';
  const mapOf = (...at: [line: number, column: number, source: string | null][]) => {
    const gen = new SourceMapGenerator();
    for (const [line, column, source] of at) gen.addMapping(source ? { generated: { line, column }, original: { line: 1, column: 0 }, source } : ({ generated: { line, column } } as never));
    return new SourceMapConsumer(JSON.parse(gen.toString()));
  };
  const lib = '../../node_modules/pdf/index.js';
  const place = { start: 13, end: 20 };

  test('a place that maps only to a library is one, whatever is around it', () => {
    assert.equal(isLibraryCode(script, mapOf([1, 0, '../../src/a.ts'], [2, 0, lib], [3, 0, '../../src/b.ts']), place), true);
  });
  test('a project file before it, inside it, or an unmapped part is not', () => {
    assert.equal(isLibraryCode(script, mapOf([1, 0, '../../src/a.ts'], [3, 0, lib]), place), false);
    assert.equal(isLibraryCode(script, mapOf([2, 0, lib], [2, 5, '../../src/a.ts']), place), false);
    assert.equal(isLibraryCode(script, mapOf([2, 0, lib], [2, 5, null]), place), false);
    assert.equal(isLibraryCode(script, mapOf([3, 0, lib]), place), false);
  });
});

test('inlineFromUrl reads the script in a data: URL, and nothing from a blob or a damaged URL', () => {
  const text = "const s = 'é, 1';\n//# sourceMappingURL=clock-abc.js.map\n";
  for (const url of [`data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`, `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`]) {
    const inline = inlineFromUrl(url);
    assert.equal(inline.text, text);
    assert.equal(inline.sourceMapURL, 'clock-abc.js.map');
    assert.ok(inline.hash);
  }
  assert.equal(inlineFromUrl('data:text/javascript,postMessage(1)').sourceMapURL, undefined);
  assert.deepEqual(inlineFromUrl('blob:http://localhost/1234'), {});
  assert.deepEqual(inlineFromUrl('data:text/javascript,%E0%A4%A'), {});
});
