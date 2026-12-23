// `niddy doctor`: checks a Playwright project's niddy setup, then the last run's records, then
// that no record or saved map holds source code (see privacy.ts).
//
// Setup comes from Playwright itself: `playwright test --list` with doctor-reporter.ts, so the
// config resolves exactly as in a real run. Any ✗ makes the doctor exit non-zero, and so does a
// run where fewer than all recordable tests were recorded.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DoctorListing, DoctorProject, DoctorTest } from './doctor-reporter.ts';
import { installedVersion } from './fingerprint.ts';
import { minimumPlaywright, playwrightProblem } from './playwright-version.ts';
import { scanForSource } from './privacy.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.extname(fileURLToPath(import.meta.url));
const reporterPath = path.join(here, `doctor-reporter${ext}`);
const globalSetupPath = path.join(here, `global-setup${ext}`);

type Line = { level: 'ok' | 'fail' | 'note'; text: string; details?: string[] };
export type Diagnosis = { sections: { title: string; lines: Line[] }[]; ok: boolean };

/** Runs `playwright test --list` in `cwd` with the doctor reporter, and returns what it saw. */
export function listProject(cwd: string, config?: string): DoctorListing {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-doctor-')), 'listing.json');
  let cli: string;
  try {
    cli = createRequire(path.join(cwd, 'noop.js')).resolve('@playwright/test/cli');
  } catch {
    throw new Error(`@playwright/test isn't installed in ${cwd}.`);
  }
  const args = [cli, 'test', '--list', `--reporter=${reporterPath}`, ...(config ? ['--config', config] : [])];
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { ...process.env, NIDDY_DOCTOR_OUT: out },
    encoding: 'utf8',
  });
  if (!fs.existsSync(out)) {
    throw new Error(`Playwright couldn't list the tests:\n${(result.stderr || result.stdout).trim()}`);
  }
  const listing = JSON.parse(fs.readFileSync(out, 'utf8')) as DoctorListing;
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  return listing;
}

/**
 * Whether a globalSetup entry is niddy's: this copy's, or another copy of the niddy package's,
 * source or built. A project can load the built package while the doctor runs from source, as in
 * niddy's own repository, so the path alone can't decide.
 */
export function isNiddyGlobalSetup(file: string): boolean {
  const strip = (p: string) => path.resolve(p).replace(/\.(ts|js|mjs|cjs)$/, '');
  if (strip(file) === strip(globalSetupPath)) return true;
  if (!/^global-setup\.(ts|js)$/.test(path.basename(file))) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(path.resolve(file)), '..', 'package.json'), 'utf8')) as { name?: string };
    return pkg.name === 'niddy';
  } catch {
    return false;
  }
}

const keepsRenderDocumentOff = (args: string[]) =>
  args.some((a) => a.startsWith('--disable-features=') && a.slice('--disable-features='.length).split(',').includes('RenderDocument'));

/** `import { test } from '@playwright/test'` (or `test as x`), not type-only, not just `expect`. */
export function importsPlaywrightTest(source: string): boolean {
  const imports = source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]@playwright\/test['"]/g);
  for (const [, typeOnly, names] of imports) {
    if (typeOnly) continue;
    for (const name of names.split(',').map((n) => n.trim())) {
      if (/^test(\s+as\s+\w+)?$/.test(name)) return true;
    }
  }
  return false;
}

// Build output that never reaches the browser (Next.js keeps server code, caches and types here).
const notServed = new Set(['server', 'cache', 'types', 'dev', 'diagnostics', 'standalone', 'node_modules']);

function scripts(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!notServed.has(entry.name)) found.push(...scripts(full));
    } else if (/\.(m?js)$/.test(entry.name)) found.push(full);
  }
  return found;
}

function hasSourceMap(file: string): boolean {
  const tail = fs.readFileSync(file, 'utf8').slice(-1000);
  return /\/\/[#@] sourceMappingURL=\S+\s*$/.test(tail) || fs.existsSync(`${file}.map`);
}

type RecordFile = { test: { id?: string }; incomplete: boolean; touched: string[] };

function readRecords(dir: string): RecordFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as RecordFile);
}

export function diagnose(listing: DoctorListing, cwd: string, run: string): Diagnosis {
  const setup: Line[] = [];
  const maps: Line[] = [];
  const results: Line[] = [];
  const rel = (p: string) => path.relative(cwd, p) || '.';

  // Playwright itself: --test-list, event recording and repro's stress need the floor.
  const tooOld = playwrightProblem(cwd);
  if (tooOld) setup.push({ level: 'fail', text: tooOld });
  else setup.push({ level: 'ok', text: `@playwright/test ${installedVersion(cwd, '@playwright/test')} is ${minimumPlaywright()} or later` });

  // Spec files that bypass niddy's test.
  const files = [...new Set(listing.tests.map((t) => t.file))].sort();
  const direct = files.filter((f) => importsPlaywrightTest(fs.readFileSync(f, 'utf8')));
  if (direct.length) {
    setup.push({
      level: 'fail',
      text: `${direct.length} of ${files.length} test files import test from @playwright/test, so their tests aren't recorded. Import it from niddy/playwright.`,
      details: direct.map(rel),
    });
  } else {
    setup.push({ level: 'ok', text: `No test file imports test from @playwright/test directly (${files.length} files)` });
  }

  // Global setup.
  if (listing.globalSetup.some(isNiddyGlobalSetup)) {
    setup.push({ level: 'ok', text: 'globalSetup includes niddyGlobalSetup' });
  } else {
    setup.push({
      level: 'fail',
      text: "globalSetup doesn't include niddyGlobalSetup, so records from earlier runs pile up and get mixed into this one.",
    });
  }

  // Projects.
  const chromium = listing.projects.filter((p) => p.browser === 'chromium');
  for (const p of listing.projects) {
    const name = p.name ? `Project "${p.name}"` : 'The project';
    if (p.browser !== 'chromium') {
      setup.push({ level: 'note', text: `${name} runs ${p.browser}. niddy can't record it: coverage is Chromium-only, so selection runs the tests here that it selects in Chromium, and all of them when a changed file branches on the browser.` });
    } else if (keepsRenderDocumentOff(p.launchArgs)) {
      setup.push({ level: 'ok', text: `${name} launches Chromium with niddyChromiumArgs` });
    } else {
      setup.push({
        level: 'fail',
        text: `${name} doesn't launch Chromium with niddyChromiumArgs, so coverage from before each full-page navigation is lost. Add them to use.launchOptions.args in the config.`,
      });
    }
  }

  // Source maps, once per build directory.
  const builds = new Map<string, DoctorProject>();
  for (const p of chromium) builds.set(path.resolve(cwd, p.distDir), p);
  for (const [dir, p] of builds) {
    if (!fs.existsSync(dir)) {
      maps.push({ level: 'fail', text: `${rel(dir)} doesn't exist. Build the app first, or set niddyDistDir to where the build goes.` });
      continue;
    }
    const all = scripts(dir);
    const missing = all.filter((f) => !hasSourceMap(f));
    if (all.length === 0) {
      maps.push({ level: 'fail', text: `${rel(dir)} has no scripts. Build the app, or set niddyDistDir.` });
    } else if (missing.length === all.length) {
      maps.push({ level: 'fail', text: `None of the ${all.length} scripts in ${rel(dir)} has a source map, so nothing can be mapped to your files. Turn source maps on in the build.` });
    } else if (missing.length) {
      maps.push({
        level: 'note',
        text: `${all.length - missing.length} of ${all.length} scripts in ${rel(dir)} have source maps (served at ${p.publicPath}). Code only in the others can't be recorded:`,
        details: missing.slice(0, 5).map(rel).concat(missing.length > 5 ? [`and ${missing.length - 5} more`] : []),
      });
    } else {
      maps.push({ level: 'ok', text: `All ${all.length} scripts in ${rel(dir)} have source maps (served at ${p.publicPath})` });
    }
  }

  // The last run.
  const recordable = listing.tests.filter((t) => !t.skipped && chromium.some((p) => p.name === t.project));
  const outDirs = [...new Set(chromium.map((p) => path.resolve(cwd, p.outDir, 'runs', run)))];
  const records = outDirs.flatMap(readRecords);
  const byId = new Map<string, RecordFile[]>();
  for (const r of records) if (r.test.id) byId.set(r.test.id, [...(byId.get(r.test.id) ?? []), r]);
  const problems: { test: DoctorTest; why: string }[] = [];
  for (const t of recordable) {
    const found = byId.get(t.id);
    if (!found) problems.push({ test: t, why: 'no record' });
    else if (found.some((r) => r.incomplete)) problems.push({ test: t, why: 'incomplete' });
    else if (found.some((r) => r.touched.length === 0)) problems.push({ test: t, why: 'no source files recorded' });
  }
  const recorded = recordable.length - problems.length;
  const label = (t: DoctorTest) => `${rel(t.file)} › ${t.title}${t.project ? ` [${t.project}]` : ''}: `;
  if (records.length === 0) {
    results.push({ level: 'fail', text: `No records for run "${run}" in ${outDirs.map(rel).join(', ')}. Run your tests, then the doctor.` });
  } else if (problems.length === 0) {
    results.push({ level: 'ok', text: `${recorded} of ${recordable.length} tests recorded` });
  } else {
    const empty = problems.filter((p) => p.why === 'no source files recorded').length;
    results.push({
      level: 'fail',
      text: `${recorded} of ${recordable.length} tests recorded. Selection must always run the rest.`,
      details: problems.slice(0, 10).map((p) => label(p.test) + p.why).concat(problems.length > 10 ? [`and ${problems.length - 10} more`] : []),
    });
    if (empty) {
      const mapsFailed = maps.some((l) => l.level === 'fail');
      results.push({
        level: 'note',
        text: mapsFailed
          ? 'Records with no source files follow from the source map problem above.'
          : 'Records with no source files usually mean niddy can’t find the build: check niddyDistDir and niddyPublicPath (Next.js: .next and /_next/).',
      });
    }
  }
  const skipped = listing.tests.filter((t) => t.skipped).length;
  const others = listing.tests.filter((t) => !t.skipped && !chromium.some((p) => p.name === t.project)).length;
  if (skipped) results.push({ level: 'note', text: `${skipped} skipped test(s) aren't counted.` });
  if (others) results.push({ level: 'note', text: `${others} test(s) in non-Chromium projects aren't counted.` });

  // No source code in the last run's records or in any saved map.
  const privacy: Line[] = [];
  const mapDirs = [...new Set(chromium.map((p) => path.resolve(cwd, p.outDir, 'maps')))];
  const scan = scanForSource(cwd, outDirs, mapDirs);
  const scanned = `${scan.records} record(s)${scan.events ? `, ${scan.events} event recording(s)` : ''} and ${scan.maps} map(s)`;
  if (scan.leaks.length) {
    privacy.push({
      level: 'fail',
      text: `Source code found, scanning ${scanned}. niddy never stores source; please report this as a bug.`,
      details: scan.leaks.slice(0, 10).concat(scan.leaks.length > 10 ? [`and ${scan.leaks.length - 10} more`] : []),
    });
  } else if (scan.records + scan.maps) {
    privacy.push({ level: 'ok', text: `No source code in ${scanned}` });
  }

  const sections = [
    { title: 'Setup', lines: setup },
    { title: 'Source maps', lines: maps },
    { title: `Last run ("${run}")`, lines: results },
    { title: 'Privacy', lines: privacy },
  ];
  return { sections, ok: sections.every((s) => s.lines.every((l) => l.level !== 'fail')) };
}

export function format(d: Diagnosis, configFile: string | undefined, cwd: string): string {
  const mark = { ok: '✓', fail: '✗', note: '-' };
  const out = [`\nniddy doctor${configFile ? ` (${path.relative(cwd, configFile)})` : ''}`];
  for (const s of d.sections) {
    if (s.lines.length === 0) continue;
    out.push('', s.title);
    for (const l of s.lines) {
      out.push(`  ${mark[l.level]} ${l.text}`);
      for (const detail of l.details ?? []) out.push(`      ${detail}`);
    }
  }
  out.push('', d.ok ? 'All good.' : 'Fix the ✗ items above.', '');
  return out.join('\n');
}

/** Entry point for `niddy doctor [--config <file>] [--run <name>]`. Returns the exit code. */
export function runDoctor(args: string[]): number {
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const cwd = process.cwd();
  const run = flag('run') ?? process.env.NIDDY_RUN ?? process.env.NIDDY_MODE ?? 'snapshot';
  let listing: DoctorListing;
  try {
    listing = listProject(cwd, flag('config'));
  } catch (e) {
    console.error(`niddy doctor: ${(e as Error).message}`);
    return 1;
  }
  const diagnosis = diagnose(listing, cwd, run);
  console.log(format(diagnosis, listing.configFile, cwd));
  return diagnosis.ok ? 0 : 1;
}
