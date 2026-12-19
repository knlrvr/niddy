#!/usr/bin/env node
// niddy CLI.
//
//   npx niddy map [--run <name>] [--dir <path>] [--json]
//     Reads <dir>/runs/<run>/*.json (defaults: .niddy, the newest run) and prints, for each test
//     attempt, the source files it touched. A retried test has one record per attempt.
//
//   npx niddy doctor [--config <file>] [--run <name>]
//     Checks the project's niddy setup and the last run's records. See src/doctor.ts.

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
  npx niddy doctor [--config <file>] [--run <name>]      check the setup and the last run's records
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
    .sort(
      (a, b) =>
        `${a.test.file} ${a.test.titlePath.join(' ')}`.localeCompare(`${b.test.file} ${b.test.titlePath.join(' ')}`) ||
        a.test.project.localeCompare(b.test.project) ||
        a.attempt.retry - b.attempt.retry,
    );
  return { run, records };
}

/** One logical test, across its attempts. Schema 1 records have no test ID. */
const testKey = (r) => r.test.id ?? `${r.test.project}|${r.test.file}|${r.test.titlePath.join(' › ')}`;

function map() {
  const { run, records } = loadRun();
  if (rest.includes('--json')) {
    const out = records.map((r) => ({ test: r.test, attempt: r.attempt, touched: r.touched, incomplete: r.incomplete }));
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const files = new Set(records.flatMap((r) => r.touched));
  const tests = new Set(records.map(testKey));
  const attempts = records.length === tests.size ? '' : ` (${records.length} attempts)`;
  console.log(`\nniddy map: run "${run}", ${tests.size} tests${attempts}, ${files.size} source files\n`);
  for (const r of records) {
    const retried = r.attempt.retry > 0 || r.attempt.status !== 'passed';
    const attempt = retried ? `  (retry ${r.attempt.retry}: ${r.attempt.status})` : '';
    const status = r.incomplete ? '  (incomplete: a page closed before its coverage was read)' : '';
    console.log(`${r.test.file} › ${r.test.titlePath.join(' › ')}${attempt}${status}`);
    for (const f of r.touched) console.log(`    ${f}${r.executed.includes(f) ? '' : '  (loaded only)'}`);
    if (r.touched.length === 0) console.log('    (no source files recorded)');
    if (r.errors?.length) console.log(`    errors: ${r.errors.join(' | ')}`);
  }

  // The inverse view is the one selection will use: changed file -> tests to run. A test counts
  // once, whichever of its attempts touched the file.
  console.log('\nTests per source file:');
  for (const f of [...files].sort()) {
    const n = new Set(records.filter((r) => r.touched.includes(f)).map(testKey)).size;
    console.log(`    ${String(n).padStart(3)}  ${f}`);
  }
  const incomplete = new Set(records.filter((r) => r.incomplete).map(testKey)).size;
  if (incomplete) console.log(`\n${incomplete} test(s) have incomplete coverage. Selection must always run them.`);
  console.log('');
}

switch (command) {
  case 'map':
    map();
    break;
  case 'doctor': {
    const { runDoctor } = await import('../src/doctor.ts');
    process.exitCode = runDoctor(rest);
    break;
  }
  case undefined:
  case 'help':
  case '--help':
    usage();
    break;
  default:
    console.error(`Unknown command "${command}".\n`);
    usage(1);
}
