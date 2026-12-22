// Safety rules: changes that run the whole suite, whatever the map says, because the map can't
// see what they reach. Each rule has a name, so a fallback says which one fired.
//
// | Rule           | Files                                                           |
// | -------------- | --------------------------------------------------------------- |
// | dependencies   | package.json, lockfiles, package manager and Node version files |
// | build-config   | bundler, framework, TypeScript, Babel and PostCSS config, the   |
// |                | Playwright and niddy config                                     |
// | env            | .env files                                                      |
// | global-css     | stylesheets that aren't CSS modules                             |
// | public-assets  | public/ and static/, and images, fonts and media anywhere       |
// | server-code    | route handlers, middleware, api/, app/api/, pages/api/,         |
// |                | server/, *.server.* files,                                      |
// |                | 'use server' and server-only modules, getServerSideProps pages, |
// |                | and Next.js app router files the map doesn't know               |
// | config         | the config's runEverything globs                                |
//
// The rules apply even to files the map knows: a 'use server' module can be in the map because
// the browser loads its stub, but what it does on the server is invisible to coverage.

import path from 'node:path';
import type { ChangedFile } from './changed-files.ts';
import { matchesAny } from './config.ts';
import { CONFIG_FILE, LOCKFILES } from './fingerprint.ts';

export type SafetyRule = 'dependencies' | 'build-config' | 'env' | 'global-css' | 'public-assets' | 'server-code' | 'config';

export type RuleHit = { rule: SafetyRule; reason: string };

export type SafetyContext = {
  /** The config's runEverything globs, matched against paths from the repo root. */
  runEverything: readonly string[];
  /** True if the map knows the file (by any of its paths). */
  inMap: (change: ChangedFile) => boolean;
  /** The changed file's text in the pull request, or null if it's gone or unreadable. */
  read: (projectPath: string) => string | null;
};

const DEPENDENCY_FILES = new Set([
  ...LOCKFILES,
  'package.json',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnpmfile.cjs',
  'pnpm-workspace.yaml',
  '.nvmrc',
  '.node-version',
  '.tool-versions',
]);
const TEST_CONFIG = /^(?:playwright|niddy)\.config\.[cm]?[jt]s$/;
const ENV_FILE = /^\.env(?:\..+)?$/;
const STYLESHEET = /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)$/i;
const CSS_MODULE = /\.module\.[a-z]+$/i;
const ASSET = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp4|webm|ogg|mp3|wav|flac|m4a|pdf)$/i;
const SCRIPT = /\.[cm]?[jt]sx?$/;

// Server-only places, as globs over the project path with any leading src/ removed.
const SERVER_PATHS = [
  'middleware.{js,ts,mjs,cjs}',
  'instrumentation.{js,ts,mjs,cjs}',
  '**/app/**/route.{js,ts,jsx,tsx,mjs,cjs}',
  'app/**/route.{js,ts,jsx,tsx,mjs,cjs}',
  'app/api/**',
  'pages/api/**',
  'server/**',
  '**/*.server.*',
  '**/+server.*',
];
// Next.js app router files. One the map knows ran in the browser; one it doesn't is a server
// component, or code no test reached.
const APP_ROUTER_FILE = /(?:^|\/)app\/(?:.*\/)?(?:page|layout|template|loading|error|global-error|not-found|default)\.[jt]sx?$/;
const SERVER_DIRECTIVE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use server['"]/;
const SERVER_ONLY_IMPORT = /\bimport\s+['"]server-only['"]/;
const SERVER_DATA_EXPORT = /\bexport\s+(?:async\s+)?(?:function|const)\s+(?:getServerSideProps|getStaticProps|getStaticPaths)\b/;

const desc = (c: ChangedFile) => (c.status === 'renamed' ? `${c.oldPath} (renamed to ${c.path})` : `${c.path} (${c.status})`);

/** The first safety rule `change` triggers, or null. */
export function safetyRule(change: ChangedFile, ctx: SafetyContext): RuleHit | null {
  const projectPaths = change.oldPath ? [change.oldPath, change.path] : [change.path];
  const repoPaths = change.oldRepoPath ? [change.oldRepoPath, change.repoPath] : [change.repoPath];
  const names = projectPaths.map((p) => path.posix.basename(p));
  const hit = (rule: SafetyRule, why: string): RuleHit => ({ rule, reason: `${desc(change)}: ${why}` });

  const glob = ctx.runEverything.find((g) => repoPaths.some((p) => matchesAny(p, [g])));
  if (glob) return hit('config', `matches "${glob}" in the config's runEverything`);
  if (names.some((n) => DEPENDENCY_FILES.has(n))) return hit('dependencies', 'dependencies can change any page');
  if (names.some((n) => CONFIG_FILE.test(n) || TEST_CONFIG.test(n))) return hit('build-config', 'build, framework and test config shape every test');
  if (names.some((n) => ENV_FILE.test(n))) return hit('env', 'environment files can change what any page does');
  if (names.some((n) => STYLESHEET.test(n) && !CSS_MODULE.test(n))) return hit('global-css', "global styles reach every page, and coverage doesn't see CSS");

  // Inside the project, from here on: a file elsewhere in a monorepo isn't this app's public/ or app/.
  const inside = projectPaths.filter((p) => !p.startsWith('../'));
  if (inside.some((p) => /^(?:public|static)\//.test(p)) || names.some((n) => ASSET.test(n))) {
    return hit('public-assets', "assets reach pages by URL, which coverage doesn't see");
  }
  const unrooted = inside.map((p) => p.replace(/^src\//, ''));
  // api/ at the project root holds serverless functions (Vercel); src/api/ is often a browser client.
  if (unrooted.some((p) => matchesAny(p, SERVER_PATHS)) || inside.some((p) => p.startsWith('api/'))) return hit('server-code', "niddy records browser code only, so it can't tell which tests reach the server");
  if (inside.some((p) => APP_ROUTER_FILE.test(p)) && !ctx.inMap(change)) {
    return hit('server-code', "an app router file the map doesn't know is a server component, which runs on the server where niddy can't see it");
  }
  if (change.status !== 'deleted' && SCRIPT.test(change.path)) {
    const text = ctx.read(change.path);
    if (text && SERVER_DIRECTIVE.test(text)) return hit('server-code', "it declares 'use server', so its work happens on the server");
    if (text && SERVER_ONLY_IMPORT.test(text)) return hit('server-code', "it imports server-only, so it runs on the server");
    if (text && SERVER_DATA_EXPORT.test(text)) return hit('server-code', 'it loads data on the server (getServerSideProps, getStaticProps or getStaticPaths)');
  }
  return null;
}
