#!/usr/bin/env node
// niddy CLI. For now it has one job: show what the recorder saw.
//
//   npx niddy map [--run <name>] [--dir <path>] [--json]
//
// Reads <dir>/runs/<run>/*.json (defaults: .niddy, the newest run) and prints, for each test,
// the source files it touched.

import fs from 'node:fs';
import path from 'node:path';

const [command, ...rest] = process.argv.slice(2);

function flag(name, fallback) {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
}

function usage(code = 0) {
  console.log(`niddy: records which source files each Playwright test runs

Usage:
  npx niddy map [--run <name>] [--dir <path>] [--json]   show each test and the files it touched
  npx niddy help                                         show this message

Recording happens in your tests: import { test, expect } from 'niddy/playwright'.`);
  process.exit(code);
}

function loadRun() {
  const dir = path.resolve(flag('dir', '.niddy'), 'runs');
  if (!fs.existsSync(dir)) {
    console.error(`No recordings in ${dir}. Run your Playwright tests with the niddy fixture first.`);
    process.exit(1);
  }
  const runs = fs
    .readdirSync(dir)
    .filter((d) => fs.statSync(path.join(dir, d)).isDirectory())
    .sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
  const run = flag('run', runs[0]);
  if (!run || !runs.includes(run)) {
    console.error(`Run "${run}" not found. Available runs: ${runs.join(', ') || 'none'}`);
    process.exit(1);
  }
  const records = fs
    .readdirSync(path.join(dir, run))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, run, f), 'utf8')))
    .sort((a, b) => `${a.test.file} ${a.test.title}`.localeCompare(`${b.test.file} ${b.test.title}`));
  return { run, records };
}

function map() {
  const { run, records } = loadRun();
  if (rest.includes('--json')) {
    const out = records.map((r) => ({ test: r.test, touched: r.touched, incomplete: r.incomplete }));
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const files = new Set(records.flatMap((r) => r.touched));
  console.log(`\nniddy map: run "${run}", ${records.length} tests, ${files.size} source files\n`);
  for (const r of records) {
    const status = r.incomplete ? '  (incomplete: a page closed before its coverage was read)' : '';
    console.log(`${r.test.file} › ${r.test.titlePath.join(' › ')}${status}`);
    for (const f of r.touched) console.log(`    ${f}${r.executed.includes(f) ? '' : '  (loaded only)'}`);
    if (r.touched.length === 0) console.log('    (no source files recorded)');
    if (r.errors?.length) console.log(`    errors: ${r.errors.join(' | ')}`);
  }

  // The inverse view is the one selection will use: changed file -> tests to run.
  console.log('\nTests per source file:');
  for (const f of [...files].sort()) {
    const n = records.filter((r) => r.touched.includes(f)).length;
    console.log(`    ${String(n).padStart(3)}  ${f}`);
  }
  const incomplete = records.filter((r) => r.incomplete).length;
  if (incomplete) console.log(`\n${incomplete} test(s) have incomplete coverage. Selection must always run them.`);
  console.log('');
}

switch (command) {
  case 'map':
    map();
    break;
  case undefined:
  case 'help':
  case '--help':
    usage();
    break;
  default:
    console.error(`Unknown command "${command}".\n`);
    usage(1);
}
