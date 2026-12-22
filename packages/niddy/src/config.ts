// niddy.config.ts: selection settings, each with a default. Put it next to playwright.config.ts.
//
//   import { defaultDocs, defineConfig } from 'niddy/config';
//   export default defineConfig({
//     alwaysRunTags: ['@smoke', '@critical'],
//     docs: [...defaultDocs, 'handbook/**'],
//     runEverything: ['src/theme/**'],
//     mode: 'selective',
//     auditShare: 0.1,
//   });
//
// Globs match paths from the top of the repository: `*` and `?` within one folder, `**` across
// folders, `{a,b}` for either.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Files that never change what the app does. A changed file the map knows is source whatever its
 * name, and Markdown outside the project directory is docs too. Other Markdown in the project
 * isn't here: an app can read it on the server, where niddy can't see it.
 */
export const defaultDocs: readonly string[] = [
  '**/{README,CHANGELOG,CONTRIBUTING,CODE_OF_CONDUCT,SECURITY,LICENSE,LICENCE,AUTHORS,NOTICE}{,.md,.markdown,.txt,.rst,.adoc}',
  'docs/**',
  '.github/**/*.md',
];

export type NiddyConfig = {
  /** Tests with any of these tags run in every selection. Default: ['@smoke']. */
  alwaysRunTags?: string[];
  /** Globs for files that add no tests when they change. Default: defaultDocs. */
  docs?: string[];
  /** Globs for files that run the whole suite when they change. Default: none. */
  runEverything?: string[];
  /**
   * What `niddy select --run` runs. 'shadow' (the default, for a new repo) works out and reports
   * the selection but runs the whole suite, so every run can be audited; 'selective' runs the
   * selection, except on a pull request sampled for audit.
   */
  mode?: Mode;
  /** In selective mode, the share of pull requests audited with a full run, from 0 to 1. Default: 0.1. */
  auditShare?: number;
};

export type Mode = 'shadow' | 'selective';
export const MODES: readonly Mode[] = ['shadow', 'selective'];

export type ResolvedConfig = Required<{ [K in keyof NiddyConfig]: NonNullable<NiddyConfig[K]> }> & {
  /** The config file it came from, or null for the defaults. */
  file: string | null;
};

export const defaults: ResolvedConfig = { alwaysRunTags: ['@smoke'], docs: [...defaultDocs], runEverything: [], mode: 'shadow', auditShare: 0.1, file: null };

/** Types a config. Returns it unchanged. */
export function defineConfig(config: NiddyConfig): NiddyConfig {
  return config;
}

const CONFIG_FILES = ['niddy.config.ts', 'niddy.config.mts', 'niddy.config.js', 'niddy.config.mjs'];

function check(config: unknown, file: string): NiddyConfig {
  const fail = (why: string) => {
    throw new Error(`${file}: ${why}`);
  };
  if (!config || typeof config !== 'object') fail('the default export must be an object, such as defineConfig({ ... }).');
  const known = Object.keys(defaults).filter((k) => k !== 'file');
  for (const [key, value] of Object.entries(config as object)) {
    if (!known.includes(key)) fail(`unknown setting "${key}". niddy knows: ${known.join(', ')}.`);
    if (key === 'mode') {
      if (!MODES.includes(value)) fail(`mode must be ${MODES.map((m) => `'${m}'`).join(' or ')}, not ${JSON.stringify(value)}.`);
    } else if (key === 'auditShare') {
      if (typeof value !== 'number' || !(value >= 0 && value <= 1)) fail(`auditShare must be a number from 0 to 1, such as 0.1 for 10% of pull requests, not ${JSON.stringify(value)}.`);
    } else if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) fail(`${key} must be a list of strings.`);
  }
  const tags = (config as NiddyConfig).alwaysRunTags ?? [];
  for (const tag of tags) if (!tag.startsWith('@')) fail(`alwaysRunTags: "${tag}" must start with @, as Playwright's tags do.`);
  return config as NiddyConfig;
}

/** Loads `file`, or the first niddy.config.* in `cwd`, over the defaults. No file means the defaults. */
export async function loadConfig(cwd: string, file?: string): Promise<ResolvedConfig> {
  const found = file ? path.resolve(cwd, file) : CONFIG_FILES.map((f) => path.join(cwd, f)).find((f) => fs.existsSync(f));
  if (!found) return { ...defaults, alwaysRunTags: [...defaults.alwaysRunTags], docs: [...defaults.docs], runEverything: [] };
  if (!fs.existsSync(found)) throw new Error(`No config file at ${found}.`);
  const config = check(((await import(pathToFileURL(found).href)) as { default?: unknown }).default, path.relative(cwd, found) || found);
  return {
    alwaysRunTags: config.alwaysRunTags ?? defaults.alwaysRunTags,
    docs: config.docs ?? [...defaults.docs],
    runEverything: config.runEverything ?? [],
    mode: config.mode ?? defaults.mode,
    auditShare: config.auditShare ?? defaults.auditShare,
    file: found,
  };
}

/** A glob as a regular expression over a whole path. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      // "**/" matches any number of folders, none included; a trailing "**" matches the rest.
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) throw new Error(`Unclosed { in the glob "${glob}".`);
      out += `(?:${glob
        .slice(i + 1, end)
        .split(',')
        .map((alt) => globToRegExp(alt).source.slice(1, -1))
        .join('|')})`;
      i = end;
    } else out += /[\\^$.|+()[\]]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(file: string, globs: readonly string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(file));
}
