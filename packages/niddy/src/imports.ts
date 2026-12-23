// A static import scan of the project: for each file, the files that import it. Selection uses it
// for files the map doesn't know (new files, type-only files, CSS modules), linking them through
// their importers.
//
// The scan reads every script, stylesheet and JSON file git knows in the project (tracked, or untracked and
// not ignored), and finds import, export-from, dynamic import() and require() specifiers, type-only
// imports included. Relative specifiers are resolved the way bundlers do (extensions, index
// files, .js written for .ts), and so are the project tsconfig's or jsconfig's `paths`. A relative
// import or path that leaves the project (../shared/format.ts) resolves too, if the file is on
// disk, though files out there aren't scanned for their own imports. Package imports are skipped:
// they're dependencies, which the safety rules and the workspace (workspace.ts) cover.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './expand.ts';
import { mentionsIn } from './workspace.ts';

// JSON is read so test data and config imported from scripts resolve; it imports nothing itself.
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|sass|less|json)$/;
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '.vue', '.svelte', '.astro'];

// import x from 'a'; import { x } from 'a'; import type { X } from 'a'; import 'a'; export * from 'a';
// export { x } from 'a'; import('a'); require('a'); and CSS @import 'a' / @import url('a').
const SPECIFIERS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /@import\s+(?:url\(\s*)?['"]([^'"\n]+)['"]/g,
];

/** The import specifiers in a file's text. */
export function specifiers(text: string): string[] {
  // Comments can hold example imports; drop them, keeping line breaks.
  const code = stripComments(text);
  const out = new Set<string>();
  for (const re of SPECIFIERS) for (const m of code.matchAll(re)) out.add(m[1]);
  return [...out];
}

type Aliases = { pattern: string; targets: string[] }[];

/** The project tsconfig's (or jsconfig's) `paths`, with targets made project-relative. */
function readAliases(projectDir: string): Aliases {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const file = path.join(projectDir, name);
    if (!fs.existsSync(file)) continue;
    // JSONC: strip comments and trailing commas.
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('"') ? m : ''))
      .replace(/,(\s*[}\]])/g, '$1');
    let options: { baseUrl?: string; paths?: Record<string, string[]> };
    try {
      options = (JSON.parse(text) as { compilerOptions?: typeof options }).compilerOptions ?? {};
    } catch {
      return [];
    }
    const base = options.baseUrl ?? '.';
    return Object.entries(options.paths ?? {}).map(([pattern, targets]) => ({
      pattern,
      targets: targets.map((t) => path.posix.normalize(path.posix.join(base, t))),
    }));
  }
  return [];
}

export class ImportGraph {
  /** By project path: the project paths of the files that import it. */
  private importers = new Map<string, Set<string>>();
  /** By project path: the project paths of the files it imports. */
  private imports = new Map<string, Set<string>>();
  readonly files: Set<string>;
  /** Files outside the project that project files import. */
  readonly outside = new Set<string>();
  /** Every scanned file's text without comments, to look for names in. */
  private code: string[] = [];
  private exists: (projectPath: string) => boolean;

  /**
   * `files` maps each project path to its text. `exists` says whether a path outside the project
   * (../x) is a file, so imports that leave the project resolve.
   */
  constructor(files: Map<string, string>, aliases: Aliases = [], exists: (projectPath: string) => boolean = () => false) {
    this.files = new Set(files.keys());
    this.exists = exists;
    for (const [file, text] of files) {
      this.code.push(file.endsWith('.json') ? text : stripComments(text));
      if (file.endsWith('.json')) continue;
      for (const spec of specifiers(text)) {
        const target = this.resolve(file, spec, aliases);
        if (!target || target === file) continue;
        this.importers.set(target, (this.importers.get(target) ?? new Set()).add(file));
        this.imports.set(file, (this.imports.get(file) ?? new Set()).add(target));
        if (target.startsWith('../')) this.outside.add(target);
      }
    }
  }

  /** True if any scanned file names `needle` as a word, outside comments. */
  mentions(needle: string): boolean {
    return this.code.some((c) => c.includes(needle) && mentionsIn(c, needle));
  }

  /** The files that import `file` directly, sorted. */
  importersOf(file: string): string[] {
    return [...(this.importers.get(file) ?? [])].sort();
  }

  /** The project files `file` imports directly, sorted. */
  importsOf(file: string): string[] {
    return [...(this.imports.get(file) ?? [])].sort();
  }

  private resolve(from: string, spec: string, aliases: Aliases): string | null {
    const clean = spec.split(/[?#]/)[0];
    const candidates: string[] = [];
    if (clean.startsWith('./') || clean.startsWith('../')) {
      candidates.push(path.posix.normalize(path.posix.join(path.posix.dirname(from), clean)));
    } else {
      for (const { pattern, targets } of aliases) {
        const star = pattern.indexOf('*');
        if (star < 0 ? clean !== pattern : !(clean.startsWith(pattern.slice(0, star)) && clean.endsWith(pattern.slice(star + 1)))) continue;
        const middle = star < 0 ? '' : clean.slice(star, clean.length - (pattern.length - star - 1));
        for (const t of targets) candidates.push(path.posix.normalize(t.replace('*', middle)));
      }
    }
    for (const base of candidates) {
      const tries = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)];
      // TypeScript's ESM style: './money.js' names money.ts.
      const js = /\.([cm]?)js(x?)$/.exec(base);
      if (js) tries.push(base.replace(/\.[cm]?jsx?$/, `.${js[1]}ts${js[2]}`));
      const hit = tries.find((t) => this.files.has(t)) ?? (base.startsWith('../') ? tries.find((t) => this.exists(t)) : undefined);
      if (hit) return hit;
    }
    return null;
  }
}

/** Scans the project's scripts and stylesheets that git knows (tracked, or untracked and not ignored). */
export function scanImports(projectDir: string): ImportGraph {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: projectDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const files = new Map<string, string>();
  for (const file of new Set(listed.split('\0').filter((f) => SOURCE.test(f)))) {
    const full = path.join(projectDir, file);
    // A deleted file can still be listed as tracked until it's committed.
    if (fs.existsSync(full)) files.set(file, fs.readFileSync(full, 'utf8'));
  }
  const exists = (p: string) => {
    try {
      return fs.statSync(path.join(projectDir, p)).isFile();
    } catch {
      return false;
    }
  };
  return new ImportGraph(files, readAliases(projectDir), exists);
}
