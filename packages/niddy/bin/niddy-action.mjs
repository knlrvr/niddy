#!/usr/bin/env node
// The GitHub Action's entry (action.yml). niddy runs its TypeScript source directly, which needs
// Node 22.18 or later; this file is plain JavaScript so an older Node gets a clear message.

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.log(`::error::niddy needs Node 22.18 or later, and this job has ${process.versions.node}. Add actions/setup-node with node-version: 22 (or lts/*) before niddy.`);
  process.exit(1);
}
await import('../src/action/run.ts');
