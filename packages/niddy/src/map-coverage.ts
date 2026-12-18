// Turns raw V8 coverage (byte ranges in bundled chunks) into repo source files.
//
// A file is "executed" if any mapped byte inside one of its functions ran, and
// "evaluated" if only its module top-level code ran (the chunk loaded, but none of
// its functions were called). "touched" is the union, which is what selection uses.

import fs from 'node:fs';
import path from 'node:path';
import { SourceMapConsumer } from 'source-map-js';

export type Range = { startOffset: number; endOffset: number; count: number };
export type FunctionCoverage = { functionName: string; isBlockCoverage: boolean; ranges: Range[] };
export type ScriptCoverage = { url: string; functions: FunctionCoverage[] };

type LoadedScript = { length: number; mappings: { offset: number; source: string }[] } | null;

export type FileSets = { executed: Set<string>; evaluated: Set<string>; unmappedScripts: Set<string> };

export class CoverageMapper {
  private cache = new Map<string, LoadedScript>();
  private distDir: string;
  private projectRoot: string;
  private sourcePrefix: string;

  constructor(distDir: string, projectRoot: string, sourcePrefix = 'src/') {
    this.distDir = distDir;
    this.projectRoot = projectRoot;
    this.sourcePrefix = sourcePrefix;
  }

  newFileSets(): FileSets {
    return { executed: new Set(), evaluated: new Set(), unmappedScripts: new Set() };
  }

  /** Adds one coverage snapshot (all scripts from one CDP takePreciseCoverage call) to `sets`. */
  addSnapshot(snapshot: ScriptCoverage[], sets: FileSets): void {
    for (const script of snapshot) {
      if (!script.url.startsWith('http')) continue;
      const loaded = this.load(script.url);
      if (!loaded) {
        sets.unmappedScripts.add(script.url);
        continue;
      }
      this.addScript(script, loaded, sets);
    }
  }

  private addScript(script: ScriptCoverage, loaded: NonNullable<LoadedScript>, sets: FileSets): void {
    // The script's top-level "function" spans the whole file; everything else is a real function or block.
    const ranges: (Range & { topLevel: boolean })[] = [];
    for (const fn of script.functions) {
      const topLevel = fn.functionName === '' && fn.ranges[0]?.startOffset === 0;
      for (const r of fn.ranges) ranges.push({ ...r, topLevel });
    }

    for (const m of loaded.mappings) {
      // The innermost (shortest) range containing this byte decides its count.
      let best: (typeof ranges)[number] | undefined;
      for (const r of ranges) {
        if (r.startOffset <= m.offset && m.offset < r.endOffset) {
          if (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset) best = r;
        }
      }
      if (!best || best.count === 0) continue;
      (best.topLevel ? sets.evaluated : sets.executed).add(m.source);
    }
  }

  private load(url: string): LoadedScript {
    if (this.cache.has(url)) return this.cache.get(url)!;
    let result: LoadedScript = null;
    const file = path.join(this.distDir, decodeURIComponent(new URL(url).pathname));
    const mapFile = `${file}.map`;
    if (fs.existsSync(file) && fs.existsSync(mapFile)) {
      const text = fs.readFileSync(file, 'utf8');
      const lineStarts = [0];
      for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);

      const consumer = new SourceMapConsumer(JSON.parse(fs.readFileSync(mapFile, 'utf8')));
      const mappings: { offset: number; source: string }[] = [];
      consumer.eachMapping((m) => {
        if (!m.source) return;
        const repoPath = path
          .relative(this.projectRoot, path.resolve(path.dirname(mapFile), m.source))
          .split(path.sep)
          .join('/');
        if (!repoPath.startsWith(this.sourcePrefix)) return; // drop node_modules, Vite runtime, polyfills
        mappings.push({ offset: lineStarts[m.generatedLine - 1] + m.generatedColumn, source: repoPath });
      });
      result = { length: text.length, mappings };
    }
    this.cache.set(url, result);
    return result;
  }
}
