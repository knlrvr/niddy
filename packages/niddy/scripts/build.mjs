// Builds the published package: src/*.ts to dist/*.js with type declarations (tsconfig.build.json),
// and the CLI's entry to dist/cli.mjs, a copy of bin/niddy.mjs whose ../src/cli.ts import becomes
// ./cli.js (src/cli.ts is compiled with the rest). Node won't strip types from files under node_modules, so an installed niddy has to
// be JavaScript.
//
//   node scripts/build.mjs

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });

// TypeScript's own CLI, from its package's bin field (its exports don't list it).
const tsPackage = createRequire(import.meta.url).resolve('typescript/package.json');
const tsc = path.join(path.dirname(tsPackage), JSON.parse(fs.readFileSync(tsPackage, 'utf8')).bin.tsc);
const built = spawnSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.build.json')], { cwd: root, encoding: 'utf8' });
if (built.status !== 0) {
  console.error(built.stdout, built.stderr);
  process.exit(1);
}

const source = fs.readFileSync(path.join(root, 'bin', 'niddy.mjs'), 'utf8');
const cli = source.replace(/(['"])\.\.\/src\/([\w/-]+)\.ts\1/g, '$1./$2.js$1');
fs.writeFileSync(path.join(dist, 'cli.mjs'), cli, { mode: 0o755 });

// tsc rewrites the JavaScript's imports but leaves the declarations naming .ts files, which
// aren't published. Point them at the .js, as a consumer's TypeScript expects from a package.
for (const file of fs.readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith('.d.ts'))) {
  const full = path.join(dist, file);
  const text = fs.readFileSync(full, 'utf8');
  fs.writeFileSync(full, text.replace(/((?:from\s+|import\()\s*(['"])\.{1,2}\/[^'"]*?)\.ts\2/g, '$1.js$2'));
}

// Anything left that names a .ts file would fail once installed.
const problems = [];
for (const file of fs.readdirSync(dist, { recursive: true }).map(String).filter((f) => /\.(m?js|d\.ts)$/.test(f))) {
  const text = fs.readFileSync(path.join(dist, file), 'utf8');
  for (const m of text.matchAll(/(?:from\s+|import\()\s*(['"])(\.[^'"]*\.ts)\1/g)) problems.push(`dist/${file} imports ${m[2]}`);
}
if (problems.length) {
  console.error(`The build left .ts imports:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Built ${fs.readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith('.js')).length} modules and the CLI to dist/.`);
