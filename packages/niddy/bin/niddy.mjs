#!/usr/bin/env node
// niddy's command line: src/cli.ts, where the commands are documented. niddy runs its TypeScript
// source directly, which needs Node 22.18 or later; this file is plain JavaScript so an older
// Node gets a clear message. The published package's dist/cli.mjs is this file, importing
// ./cli.js instead (scripts/build.mjs).

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`niddy needs Node 22.18 or later, and this is ${process.versions.node}.`);
  process.exit(1);
}
await import('../src/cli.ts');
