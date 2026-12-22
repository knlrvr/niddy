// What a map was built against, so selection can tell when a pull request's build no longer
// matches it: the lockfile's hash, and a fingerprint of the build's inputs.
//
// The fingerprint hashes what shapes the build but isn't app source: the bundler's version, the
// build config files, the build script, and any files or environment variables the project names.
// Editing app source or a test leaves it unchanged, so a pull request that only changes code can
// still be selected from the map. Changing a dependency or a build option changes it.
//
// Only hashes are kept, never file contents or environment values.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type LockfileHash = { path: string; hash: string };

export type BuildFingerprint = {
  /** One hash over every input. */
  fingerprint: string;
  /** Each input and its hash, so a mismatch can say which input changed. */
  inputs: Record<string, string>;
};

export type FingerprintOptions = {
  /** More files that shape the build (an .env file, say), relative to the project directory. */
  files?: string[];
  /** Environment variables the build reads. Their values are hashed, never stored. */
  env?: string[];
  environ?: NodeJS.ProcessEnv;
};

export const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];

// Build config, looked for in the project directory. Test runner config isn't here: it decides
// which tests run, not what the build contains.
export const CONFIG_FILE =
  /^(?:vite|next|webpack|rspack|rsbuild|rollup|esbuild|postcss|tailwind|babel|svelte|astro|nuxt|remix|parcel)\.config\.[cm]?[jt]sx?$|^(?:tsconfig(?:\..+)?|jsconfig)\.json$|^\.(?:babelrc(?:\.json)?|postcssrc(?:\.json)?|browserslistrc|swcrc|parcelrc)$/;

// Packages whose version decides how source turns into bundles, when the project depends on them.
const BUNDLERS = ['next', 'vite', 'webpack', '@rspack/core', '@rsbuild/core', 'rollup', 'esbuild', 'parcel', 'astro', 'nuxt', '@sveltejs/kit', '@remix-run/dev'];

/** A text file's hash, with CRLF read as LF so a Windows checkout hashes the same. */
function hashText(bytes: Buffer): string {
  return createHash('sha256').update(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1').digest('hex');
}

const hashString = (s: string) => createHash('sha256').update(s).digest('hex');

/** A path relative to the project, with forward slashes, the same on every machine. */
const rel = (projectDir: string, file: string) => path.relative(projectDir, file).split(path.sep).join('/');

/**
 * The nearest lockfile, from the project directory up to `stopDir` (the repository root, when
 * there is one), or null.
 */
export function findLockfile(projectDir: string, stopDir?: string): string | null {
  for (let dir = path.resolve(projectDir); ; dir = path.dirname(dir)) {
    for (const name of LOCKFILES) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) return file;
    }
    if ((stopDir && path.resolve(stopDir) === dir) || path.dirname(dir) === dir) return null;
  }
}

export function hashLockfile(projectDir: string, stopDir?: string): LockfileHash | null {
  const file = findLockfile(projectDir, stopDir);
  return file ? { path: rel(projectDir, file), hash: hashText(fs.readFileSync(file)) } : null;
}

/** The installed version of a package, found the way Node would, from the project up. */
export function installedVersion(projectDir: string, name: string): string | null {
  for (let dir = path.resolve(projectDir); ; dir = path.dirname(dir)) {
    const pkg = path.join(dir, 'node_modules', name, 'package.json');
    if (fs.existsSync(pkg)) return (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { version?: string }).version ?? null;
    if (path.dirname(dir) === dir) return null;
  }
}

/** The tsconfig files a tsconfig extends by relative path, nearest first. */
function extendedConfigs(file: string): string[] {
  const out: string[] = [];
  for (let current = file; ; ) {
    const extend = /"extends"\s*:\s*"(\.{1,2}\/[^"]+)"/.exec(fs.readFileSync(current, 'utf8'))?.[1];
    if (!extend) return out;
    let next = path.resolve(path.dirname(current), extend);
    if (!next.endsWith('.json')) next += '.json';
    if (!fs.existsSync(next) || out.includes(next) || next === file) return out;
    out.push(next);
    current = next;
  }
}

export function fingerprintBuild(projectDir: string, options: FingerprintOptions = {}): BuildFingerprint {
  const dir = path.resolve(projectDir);
  const inputs: Record<string, string> = {};

  const pkgFile = path.join(dir, 'package.json');
  const pkg = fs.existsSync(pkgFile)
    ? (JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as {
        scripts?: Record<string, string>;
        browserslist?: unknown;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      })
    : {};
  const declared = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of BUNDLERS) {
    if (declared[name]) inputs[`bundler:${name}`] = installedVersion(dir, name) ?? 'not installed';
  }
  if (pkg.scripts?.build) inputs['package.json#scripts.build'] = hashString(pkg.scripts.build);
  if (pkg.browserslist) inputs['package.json#browserslist'] = hashString(JSON.stringify(pkg.browserslist));

  const files = new Set<string>();
  for (const name of fs.readdirSync(dir)) {
    if (!CONFIG_FILE.test(name)) continue;
    const file = path.join(dir, name);
    files.add(file);
    if (name.endsWith('.json')) for (const parent of extendedConfigs(file)) files.add(parent);
  }
  for (const file of files) inputs[`file:${rel(dir, file)}`] = hashText(fs.readFileSync(file));
  for (const extra of options.files ?? []) {
    const file = path.resolve(dir, extra);
    inputs[`file:${rel(dir, file)}`] = fs.existsSync(file) ? hashText(fs.readFileSync(file)) : 'missing';
  }

  const environ = options.environ ?? process.env;
  for (const name of options.env ?? []) {
    const value = environ[name];
    inputs[`env:${name}`] = value === undefined ? 'unset' : hashString(value);
  }

  const sorted = Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { fingerprint: hashString(JSON.stringify(sorted)), inputs: sorted };
}
