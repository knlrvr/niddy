// Workers made from a blob or a data: URL. Their script has no file in the build, so its coverage
// can't be mapped like a page's. What Chrome says of the script still tells where it came from:
//
// - Vite's `?worker&inline` ends the worker's text with a sourceMappingURL naming a map in the build,
//   which lists the project files built into the worker.
// - A library that carries its worker's code in a string has that text in one of the page's scripts,
//   at a place whose source map names the library. There's no project file to miss.
// - Anything else, such as code a page puts together as it runs, could be anyone's: unknown.

import type { SourceMapConsumer } from 'source-map-js';

/** What Chrome said of a blob worker's script. */
export type InlineWorker = {
  /** Chrome's hash of the text. Not set until the script is parsed. */
  hash?: string;
  /** The text's sourceMappingURL, if it has one. */
  sourceMapURL?: string;
  /** The text. Not set if the worker closed before it was read. Never written to a record. */
  text?: string;
};

// A string in a built script is written with escapes the worker's text doesn't have, in any of three
// kinds of quotes. Without these characters the two are the same: backslashes and line breaks, and
// the letters that stand for white space after a backslash.
const DROPPED = new Set('\\\n\r\tnrt');
const squeeze = (text: string) => text.replace(/[\\\n\r\tnrt]+/g, '');

/** Shorter texts could match by chance, and are rarely a library's worker. */
const MIN_LENGTH = 200;

/** Where `text` sits in `script` as a string literal, as offsets in `script`, or null. */
export function findInlined(text: string, script: string): { start: number; end: number } | null {
  const wanted = squeeze(text);
  if (wanted.length < MIN_LENGTH) return null;
  // Scripts can be megabytes, so look first for the text's longest stretch that no escape changes.
  const plain = text.split(/[\\\n\r\t'"`$]+/).reduce((a, b) => (b.length > a.length ? b : a));
  if (!script.includes(plain)) return null;
  const at = squeeze(script).indexOf(wanted);
  if (at < 0) return null;
  let kept = 0;
  let start = -1;
  for (let i = 0; i < script.length; i++) {
    if (DROPPED.has(script[i])) continue;
    if (kept === at) start = i;
    if (kept === at + wanted.length - 1) return { start, end: i + 1 };
    kept++;
  }
  return null;
}

/** Whether every source mapped from `start` to `end` in a script is a library's, in node_modules. */
export function isLibraryCode(script: string, map: SourceMapConsumer, { start, end }: { start: number; end: number }): boolean {
  const lineStarts = [0];
  for (let i = 0; i < script.length; i++) if (script.charCodeAt(i) === 10) lineStarts.push(i + 1);
  // The mapping in force at `start` began before it.
  let before: { offset: number; source: string | null } | undefined;
  const sources: (string | null)[] = [];
  map.eachMapping((m) => {
    const offset = lineStarts[m.generatedLine - 1] + m.generatedColumn;
    if (offset >= end) return;
    if (offset > start) sources.push(m.source);
    else if (!before || offset >= before.offset) before = { offset, source: m.source };
  });
  if (!before) return false;
  return [before.source, ...sources].every((source) => !!source && /(^|\/)node_modules\//.test(source));
}
