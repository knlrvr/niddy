// Turns raw V8 coverage (byte ranges in bundled chunks) into repo source files.
//
// A file is "executed" if any mapped byte inside one of its functions ran, and
// "evaluated" if only its module top-level code ran (the chunk loaded, but none of
// its functions were called). "touched" is the union, which is what selection uses.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceMapConsumer } from 'source-map-js';

export type Range = { startOffset: number; endOffset: number; count: number };
export type FunctionCoverage = { functionName: string; isBlockCoverage: boolean; ranges: Range[] };
export type ScriptCoverage = { url: string; functions: FunctionCoverage[] };

type LoadedScript = { length: number; mappings: { offset: number; source: string }[] } | null;

/** A loaded script, and the state of the files it was read from. */
type CacheEntry = { loaded: LoadedScript; stamps: Map<string, string> };

export type FileSets = { executed: Set<string>; evaluated: Set<string>; unmappedScripts: Set<string> };

/**
 * Maps coverage for one build directory. Reading a source map is the slow part, so keep one mapper
 * for many tests: each map is read once, and again only if its files change.
 */
export class CoverageMapper {
  private cache = new Map<string, CacheEntry>();
  // Where a bundler's root (Turbopack's [project], webpack's context) sits on disk, once found.
  private bundlerRoots = new Map<string, string>();
  private distDir: string;
  private projectRoot: string;
  private sourcePrefix: string;
  private publicPath: string;

  /**
   * `publicPath` is the URL path the build directory is served at: `/` for Vite's dist, `/_next/`
   * for Next.js, which serves .next/static/... at /_next/static/....
   */
  constructor(distDir: string, projectRoot: string, sourcePrefix = 'src/', publicPath = '/') {
    this.distDir = distDir;
    this.projectRoot = projectRoot;
    this.sourcePrefix = sourcePrefix;
    this.publicPath = publicPath.endsWith('/') ? publicPath : `${publicPath}/`;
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
    const cached = this.cache.get(url);
    // The app may be rebuilt while a worker is alive, so check the files before reusing an entry.
    if (cached && [...cached.stamps].every(([file, stamp]) => fileStamp(file) === stamp)) return cached.loaded;
    const stamps = new Map<string, string>();
    const loaded = this.read(url, stamps);
    this.cache.set(url, { loaded, stamps });
    return loaded;
  }

  /** Reads a script and its map, noting in `stamps` each file the answer depends on. */
  private read(url: string, stamps: Map<string, string>): LoadedScript {
    const urlPath = decodeURIComponent(new URL(url).pathname);
    const file = urlPath.startsWith(this.publicPath)
      ? path.join(this.distDir, urlPath.slice(this.publicPath.length))
      : undefined;
    if (!file) return null;
    const text = readStamped(file, stamps);
    const map = text !== undefined ? readSourceMap(file, text, stamps) : undefined;
    if (text === undefined || !map) return null;

    const consumer = new SourceMapConsumer(map.json);
    const mappings: { offset: number; source: string }[] = [];
    // Drop node_modules, bundler runtimes and polyfills.
    const repoPaths = new Map<string, string>();
    for (const source of consumer.sources) {
      const repoPath = source && this.repoPath(source, map.dir);
      if (repoPath) repoPaths.set(source, repoPath);
    }
    // Decoding the mappings is slow, and a framework chunk has no project source to look for.
    if (repoPaths.size === 0) return { length: text.length, mappings };

    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    consumer.eachMapping((m) => {
      const repoPath = m.source && repoPaths.get(m.source);
      if (repoPath) mappings.push({ offset: lineStarts[m.generatedLine - 1] + m.generatedColumn, source: repoPath });
    });
    return { length: text.length, mappings };
  }

  /** A source map's source as a project path under the source prefix, or null. */
  private repoPath(source: string, mapDir: string): string | null {
    const file = this.sourceFile(source, mapDir);
    if (!file) return null;
    const repoPath = path.relative(this.projectRoot, file).split(path.sep).join('/');
    return repoPath.startsWith(this.sourcePrefix) ? repoPath : null;
  }

  private sourceFile(source: string, mapDir: string): string | null {
    if (source.startsWith('file://')) return fileURLToPath(source);
    // Bundler URLs: turbopack:///[project]/apps/shop/src/x.tsx, webpack://_N_E/./src/x.tsx. The
    // path after the root is relative to a directory the URL doesn't name, so find the nearest one,
    // from the project up, where that file exists. A bundler has one root, so it's found once.
    const bundler = /^([a-z][a-z0-9+.-]*):\/\/\/?(\[[^\]]+\]|[^/]*)\/(.*)$/i.exec(source);
    if (bundler) {
      const [, scheme, root, rest] = bundler;
      const key = `${scheme}://${root}`;
      const known = this.bundlerRoots.get(key);
      if (known) return path.resolve(known, rest);
      for (let dir = this.projectRoot; ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.resolve(dir, rest))) {
          this.bundlerRoots.set(key, dir);
          return path.resolve(dir, rest);
        }
        if (path.dirname(dir) === dir) return null;
      }
    }
    // Vite and most bundlers write sources relative to the map file.
    return path.resolve(mapDir, source);
  }
}

/** A file's modification time and size, or `missing`: enough to tell that a build replaced it. */
function fileStamp(file: string): string {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat ? `${stat.mtimeMs}:${stat.size}` : 'missing';
}

/** Reads a file if it exists. Stamped first, so a change during the read makes the stamp stale. */
function readStamped(file: string, stamps: Map<string, string>): string | undefined {
  const stamp = fileStamp(file);
  stamps.set(file, stamp);
  return stamp === 'missing' ? undefined : fs.readFileSync(file, 'utf8');
}

/**
 * A script's source map: the file its sourceMappingURL comment names (Next.js names maps apart
 * from their chunks), an inline data: URL, or else <file>.map.
 */
function readSourceMap(file: string, text: string, stamps: Map<string, string>): { json: string; dir: string } | undefined {
  const comment = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(text.slice(-1000));
  const ref = comment?.[1];
  if (ref?.startsWith('data:')) {
    const comma = ref.indexOf(',');
    const body = ref.slice(comma + 1);
    const json = ref.slice(0, comma).endsWith(';base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
    return { json, dir: path.dirname(file) };
  }
  const mapFile = ref ? path.resolve(path.dirname(file), decodeURIComponent(ref)) : `${file}.map`;
  const json = readStamped(mapFile, stamps);
  return json === undefined ? undefined : { json, dir: path.dirname(mapFile) };
}
