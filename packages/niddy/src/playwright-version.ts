// The oldest Playwright niddy works with, and the check against the one a project has installed.
//
// The floor is the peer dependency range in package.json, so the code, npm and the docs (see
// test/playwright-version.test.ts) can't disagree. 1.61 is the oldest release whose runs pass the
// coverage lab every time: `select --run` and `flake repro` need `playwright test --test-list`
// (1.56); on 1.56 the page side of event recording never reaches niddy, so Explain gets no
// actions; and through 1.60, `flake repro --latency` leaves most requests without the latency.

import fs from 'node:fs';
import { installedVersion } from './fingerprint.ts';

/** The oldest supported @playwright/test, from the peer dependency range (`>=<version>`). */
export function minimumPlaywright(): string {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { peerDependencies: Record<string, string> };
  return pkg.peerDependencies['@playwright/test'].replace(/^>=\s*/, '');
}

/** Whether `version` is `minimum` or later, comparing major, minor and patch as numbers. */
export function atLeast(version: string, minimum: string): boolean {
  const parts = (v: string) => v.split(/[.-]/).slice(0, 3).map((p) => Number.parseInt(p, 10) || 0);
  const a = parts(version);
  const b = parts(minimum);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/**
 * What's wrong with the project's Playwright, in words, or null: null too when none is installed,
 * which the caller reports in its own way.
 */
export function playwrightProblem(projectDir: string): string | null {
  const version = installedVersion(projectDir, '@playwright/test');
  const minimum = minimumPlaywright();
  if (!version || atLeast(version, minimum)) return null;
  return `@playwright/test ${version} is installed; niddy needs ${minimum} or later. Update it with npm install -D @playwright/test@latest.`;
}
