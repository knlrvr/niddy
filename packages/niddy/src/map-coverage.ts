// Turns raw V8 coverage (byte ranges in bundled chunks) into repo source files.
//
// A file is "executed" if any mapped byte inside one of its functions ran, and
// "evaluated" if only its module top-level code ran (the chunk loaded, but none of
// its functions were called). "touched" is the union, which is what selection uses.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceMapConsumer } from 'source-map-js';
import { findInlined, isLibraryCode, type InlineWorker } from './inline-workers.ts';

export type Range = { startOffset: number; endOffset: number; count: number };
export type FunctionCoverage = { functionName: string; isBlockCoverage: boolean; ranges: Range[] };
export type ScriptCoverage = { url: string; functions: FunctionCoverage[] };

/**
 * `sourceMap` says how the script's map names project files, when it names any: how the map is
 * linked, and how its paths are written. See sourceMapIdentity(). `mappings` are in offset order.
 */
type LoadedScript = { file: string; length: number; mappings: { offset: number; source: string }[]; sourceMap: string | null } | null;

/** A loaded script, and the state of the files it was read from. */
type CacheEntry = { loaded: LoadedScript; stamps: Map<string, string> };

export type FileSets = {
  executed: Set<string>;
  evaluated: Set<string>;
  unmappedScripts: Set<string>;
  /** How the source maps that named project files were written, one entry per distinct kind. */
  sourceMaps: Set<string>;
};

/**
 * Maps coverage for one build directory. Reading a source map is the slow part, so keep one mapper
 * for many tests: each map is read once, and again only if its files change.
 */
export class CoverageMapper {
  private cache = new Map<string, CacheEntry>();
  // Chrome's hashes of blob workers' scripts found to be a library's.
  private libraryWorkers = new Set<string>();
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
    return { executed: new Set(), evaluated: new Set(), unmappedScripts: new Set(), sourceMaps: new Set() };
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
      if (loaded.sourceMap) sets.sourceMaps.add(loaded.sourceMap);
      this.addScript(script, loaded, sets);
    }
  }

  /**
   * Counts every project file built into a script as loaded, for a worker's script: best-effort
   * coverage can forget code that ran once, as the worker started, and a worker can close before
   * it's read. At worst that picks an extra test.
   */
  addWhole(url: string, sets: FileSets): void {
    const loaded = this.load(url);
    if (!loaded) {
      // No source map, so its coverage couldn't have been mapped either.
      sets.unmappedScripts.add(url);
      return;
    }
    if (!loaded.sourceMap) return;
    sets.sourceMaps.add(loaded.sourceMap);
    for (const m of loaded.mappings) sets.evaluated.add(m.source);
  }

  /** Whether a script has project files and can load other scripts, which its own map doesn't list. */
  canLoadMore(url: string): boolean {
    const loaded = this.load(url);
    // Read again rather than kept: lost workers are rare, and a script can be megabytes.
    return !!loaded?.sourceMap && loadsOtherScripts(fs.readFileSync(loaded.file, 'utf8'));
  }

  /**
   * Counts the project files in a worker made from a blob as loaded, as addWhole() does for one with
   * a URL. Returns `loads-more` if it has project files and could load others, or `unknown` if
   * nothing says where its code came from. See inline-workers.ts.
   */
  addInlineWorker(worker: InlineWorker, sets: FileSets): 'whole' | 'loads-more' | 'unknown' {
    // The scripts read so far: the page that made the worker ran one of them.
    const files = [...this.cache.values()].flatMap(({ loaded }) => (loaded ? [loaded.file] : []));
    const name = worker.sourceMapURL;
    if (name && !name.startsWith('data:')) {
      for (const dir of new Set(files.map((file) => path.dirname(file)))) {
        const mapFile = path.resolve(dir, decodeURIComponent(name));
        if (!fs.statSync(mapFile, { throwIfNoEntry: false })?.isFile()) continue;
        const sources = new SourceMapConsumer(fs.readFileSync(mapFile, 'utf8')).sources.filter(Boolean);
        const repoPaths = sources.map((source) => this.repoPath(source, path.dirname(mapFile))).filter((p) => p !== null);
        for (const repoPath of repoPaths) sets.evaluated.add(repoPath);
        return repoPaths.length && (worker.text === undefined || loadsOtherScripts(worker.text)) ? 'loads-more' : 'whole';
      }
    }
    if (worker.hash && this.libraryWorkers.has(worker.hash)) return 'whole';
    if (!worker.hash || worker.text === undefined) return 'unknown';
    for (const file of files) {
      const script = fs.readFileSync(file, 'utf8');
      const place = findInlined(worker.text, script);
      const map = place && readSourceMap(file, script, new Map());
      if (!place || !map) continue;
      if (!isLibraryCode(script, new SourceMapConsumer(map.json), place)) return 'unknown';
      this.libraryWorkers.add(worker.hash);
      return 'whole';
    }
    return 'unknown';
  }

  private addScript(script: ScriptCoverage, loaded: NonNullable<LoadedScript>, sets: FileSets): void {
    // The script's top-level "function" spans the whole file; everything else is a real function or block.
    const ranges: (Range & { topLevel: boolean })[] = [];
    for (const fn of script.functions) {
      const topLevel = fn.functionName === '' && fn.ranges[0]?.startOffset === 0;
      for (const r of fn.ranges) ranges.push({ ...r, topLevel });
    }
    ranges.sort((a, b) => a.startOffset - b.startOffset);

    // The innermost (shortest) range containing a byte decides its count. A big script has hundreds
    // of thousands of mappings and thousands of ranges, so both are walked once, in order, rather
    // than compared with each other. `open` holds the ranges entered so far, innermost last. One
    // that has ended is dropped when it comes last, which is the only place it could be picked.
    const open: typeof ranges = [];
    let next = 0;
    const dropEnded = (offset: number) => {
      while (open.length && open[open.length - 1].endOffset <= offset) open.pop();
    };
    for (const m of loaded.mappings) {
      for (; next < ranges.length && ranges[next].startOffset <= m.offset; next++) {
        const range = ranges[next];
        dropEnded(range.startOffset);
        // V8's ranges nest, so a new one goes last, unless it's as long as the one it sits in.
        const length = range.endOffset - range.startOffset;
        let at = open.length;
        while (at > 0 && open[at - 1].endOffset - open[at - 1].startOffset <= length) at--;
        open.splice(at, 0, range);
      }
      dropEnded(m.offset);
      const innermost = open[open.length - 1];
      if (!innermost || innermost.count === 0) continue;
      (innermost.topLevel ? sets.evaluated : sets.executed).add(m.source);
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
    if (repoPaths.size === 0) return { file, length: text.length, mappings, sourceMap: null };
    const sourceMap = sourceMapIdentity(map.link, [...repoPaths.keys()]);

    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    consumer.eachMapping((m) => {
      const repoPath = m.source && repoPaths.get(m.source);
      // A map that doesn't match its script can name a line past the end, where no range reaches.
      if (repoPath) mappings.push({ offset: (lineStarts[m.generatedLine - 1] ?? text.length) + m.generatedColumn, source: repoPath });
    });
    // Nearly always in order already. addScript() relies on it.
    mappings.sort((a, b) => a.offset - b.offset);
    return { file, length: text.length, mappings, sourceMap };
  }

  /** A source map's source as a project path under the source prefix, or null. */
  private repoPath(source: string, mapDir: string): string | null {
    const file = this.sourceFile(source, mapDir);
    if (!file) return null;
    const underPrefix = (f: string) => {
      const repoPath = path.relative(this.projectRoot, f).split(path.sep).join('/');
      return repoPath.startsWith(this.sourcePrefix) ? repoPath : null;
    };
    // Vite 7 writes a worker's map as if the build directory weren't there: a map in dist/assets/
    // names ../src/x.ts, as one in assets/ would, which lands in dist/src/. So a source inside the
    // build that isn't on disk is also looked for with the map's folder cut short from the front.
    const folders = path.relative(this.projectRoot, mapDir).split(path.sep);
    const inBuild = folders[0] !== '' && folders[0] !== '..' && file.startsWith(path.join(this.projectRoot, folders[0]) + path.sep);
    if (inBuild && RELATIVE.test(source) && !fs.existsSync(file)) {
      while (folders.length) {
        folders.shift();
        const shorter = path.resolve(this.projectRoot, ...folders, source);
        const repoPath = underPrefix(shorter);
        if (repoPath && fs.existsSync(shorter)) return repoPath;
      }
    }
    return underPrefix(file);
  }

  private sourceFile(source: string, mapDir: string): string | null {
    if (source.startsWith('file://')) return fileURLToPath(source);
    // Bundler URLs: turbopack:///[project]/apps/shop/src/x.tsx, webpack://_N_E/./src/x.tsx. The
    // path after the root is relative to a directory the URL doesn't name, so find the nearest one,
    // from the project up, where that file exists. A bundler has one root, so it's found once.
    const bundler = BUNDLER_URL.exec(source);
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

/**
 * Whether a script's text has an import, static or dynamic, or uses importScripts. Asking only for
 * its type, as Emscripten's output does to tell where it runs, doesn't count. Text in a string can
 * match too, which errs on the safe side.
 */
export function loadsOtherScripts(text: string): boolean {
  const code = text.replace(/typeof\s+importScripts\b/g, '');
  return /\bimportScripts\b|\bimport\s*(?:\/\*[\s\S]*?\*\/\s*)?[({*"'`]|\bimport\s+[\w$]|\bfrom\s*["']/.test(code);
}

const RELATIVE = /^\.\.?\//;

// A bundler URL: scheme, root, and the path after the root.
const BUNDLER_URL = /^([a-z][a-z0-9+.-]*):\/\/\/?(\[[^\]]+\]|[^/]*)\/(.*)$/i;

type MapLink = 'inline' | 'named' | 'beside';

/**
 * How a map names project files, as one line: how the chunk links its map (inline as a data: URL,
 * named by its sourceMappingURL comment, or found beside it as <file>.map), then each way its
 * project sources are written: a bundler URL's scheme and root (turbopack://[project],
 * webpack://_N_E), file://, an absolute path, or a path relative to the map. A build that writes
 * its maps another way may resolve the same source differently, so a map records the kinds its
 * run saw, and selection can tell when a pull request's build doesn't match.
 */
export function sourceMapIdentity(link: MapLink, sources: string[]): string {
  const kinds = new Set<string>();
  for (const s of sources) {
    const bundler = BUNDLER_URL.exec(s);
    if (s.startsWith('file://')) kinds.add('file://');
    else if (bundler) kinds.add(`${bundler[1]}://${bundler[2]}`);
    else kinds.add(path.isAbsolute(s) ? 'absolute' : 'relative');
  }
  return `${link} ${[...kinds].sort().join(' ')}`;
}

/**
 * A file's modification time and size, or `missing`: enough to tell that a build replaced it. A
 * folder is missing too: a script written in a page's HTML has the page's URL, so at `/` its path
 * is the build directory itself.
 */
function fileStamp(file: string): string {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat?.isFile() ? `${stat.mtimeMs}:${stat.size}` : 'missing';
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
function readSourceMap(file: string, text: string, stamps: Map<string, string>): { json: string; dir: string; link: MapLink } | undefined {
  const comment = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(text.slice(-1000));
  const ref = comment?.[1];
  if (ref?.startsWith('data:')) {
    const comma = ref.indexOf(',');
    const body = ref.slice(comma + 1);
    const json = ref.slice(0, comma).endsWith(';base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
    return { json, dir: path.dirname(file), link: 'inline' };
  }
  const mapFile = ref ? path.resolve(path.dirname(file), decodeURIComponent(ref)) : `${file}.map`;
  const json = readStamped(mapFile, stamps);
  return json === undefined ? undefined : { json, dir: path.dirname(mapFile), link: ref ? 'named' : 'beside' };
}
