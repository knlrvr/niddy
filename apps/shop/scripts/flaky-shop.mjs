// The flaky storefront: this repo's storefront with the planted flakes in flakes/ applied, built
// in a throwaway clone at HEAD so the working tree is never touched. Used by flakes.mjs, and by
// the Explain checks that need flaky runs to explain.
//
// Each patch says what it plants, above its diff:
//   <one line: what goes wrong>
//   Kind: race | timing | order | state | environment | animation
//   Test: <the title of the test it makes flaky>
//   Explanation: <the signature Explain's top hypothesis should have, or `none` for noise>
//   Also: <another signature of the same cause, which counts as planted too> (optional; one per line)
//   Repro: <extra flags for niddy flake repro, if it needs any> (optional)

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { head, root, top } from './pull-requests.mjs';

export const flakesDir = path.join(root, 'flakes');
const project = path.relative(top, root);

/** The planted flakes, by name, with what each patch says about itself. */
export function readFlakes(names = []) {
  const flakes = fs
    .readdirSync(flakesDir)
    .filter((f) => f.endsWith('.patch'))
    .map((f) => f.slice(0, -'.patch'.length))
    .filter((name) => names.length === 0 || names.includes(name))
    .sort()
    .map((name) => {
      const file = path.join(flakesDir, `${name}.patch`);
      const lines = fs.readFileSync(file, 'utf8').split('diff --git')[0].trim().split('\n');
      const field = (key) => lines.find((l) => l.startsWith(`${key}: `))?.slice(key.length + 2) ?? '';
      const also = lines.filter((l) => l.startsWith('Also: ')).map((l) => l.slice('Also: '.length));
      return { name, file, what: lines[0], kind: field('Kind'), test: field('Test'), explanation: field('Explanation'), also, repro: field('Repro').split(' ').filter(Boolean) };
    });
  for (const n of names) if (!flakes.some((f) => f.name === n)) throw new Error(`No flake named "${n}" in ${path.relative(process.cwd(), flakesDir)}.`);
  return flakes;
}

/**
 * Makes the clone, applies `flakes`, builds the storefront and calls `use(app)` with the clone's
 * storefront directory. The clone is removed afterwards unless `keep` names a directory to
 * leave it in. With `workingNiddy`, the clone gets niddy's source from the working tree, committed
 * or not, so a check runs the niddy being changed.
 */
export function withFlakyShop(flakes, use, { keep, workingNiddy = false } = {}) {
  const tmp = keep ? path.resolve(keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'niddy-flaky-'));
  try {
    const clone = path.join(tmp, 'repo');
    fs.rmSync(clone, { recursive: true, force: true });
    execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', top, clone]);
    execFileSync('git', ['-C', clone, 'checkout', '-q', head]);
    // Next.js won't build from a node_modules linked in from outside the clone, so the clone gets
    // a copy-on-write (macOS) or hard-linked (Linux) copy, or a plain one if neither works.
    const fast = process.platform === 'darwin' ? ['-cR'] : process.platform === 'linux' ? ['-al'] : null;
    const modules = [path.join(top, 'node_modules'), path.join(clone, 'node_modules')];
    if (!fast || spawnSync('cp', [...fast, ...modules]).status !== 0) {
      fs.rmSync(modules[1], { recursive: true, force: true });
      execFileSync('cp', ['-R', ...modules]);
    }
    if (workingNiddy) {
      for (const dir of ['src', 'bin']) {
        const to = path.join(clone, 'packages', 'niddy', dir);
        fs.rmSync(to, { recursive: true, force: true });
        fs.cpSync(path.join(top, 'packages', 'niddy', dir), to, { recursive: true });
      }
    }
    // node_modules/niddy links to the clone's own packages/niddy, whose dist/ isn't in git.
    execFileSync(process.execPath, [path.join(clone, 'packages', 'niddy', 'scripts', 'build.mjs')], { cwd: clone, stdio: 'ignore' });
    for (const flake of flakes) {
      const applied = spawnSync('git', ['-C', clone, 'apply', flake.file], { encoding: 'utf8' });
      if (applied.status !== 0) throw new Error(`flakes/${flake.name}.patch no longer applies:\n${applied.stderr}`);
    }
    const app = path.join(clone, project);
    const build = spawnSync('npx', ['next', 'build'], { cwd: app, encoding: 'utf8', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }, maxBuffer: 64 * 1024 * 1024 });
    if (build.status !== 0) throw new Error(`The flaky storefront didn't build:\n${build.stdout}\n${build.stderr}`);
    return use(app);
  } finally {
    if (!keep) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Each test's passes and failures in a Playwright JSON report, by title. */
export function outcomes(reportFile) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const specs = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
  const byTitle = new Map();
  for (const spec of report.suites.flatMap(specs)) {
    for (const t of spec.tests) {
      for (const result of t.results) {
        const counts = byTitle.get(spec.title) ?? { passed: 0, failed: 0 };
        if (result.status === 'passed') counts.passed++;
        else counts.failed++;
        byTitle.set(spec.title, counts);
      }
    }
  }
  return byTitle;
}
