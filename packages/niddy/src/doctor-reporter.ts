// A Playwright reporter for `niddy doctor`. Run with `playwright test --list`, it writes what the
// doctor needs to NIDDY_DOCTOR_OUT: the resolved config (Playwright's own loader read it, so
// TypeScript configs, presets and `devices` all resolve the same way they do in a real run) and
// every test with its project. --list runs neither globalSetup nor the web server.

import fs from 'node:fs';
import type { FullConfig, Reporter, Suite } from '@playwright/test/reporter';

export type DoctorProject = {
  name: string;
  browser: string;
  launchArgs: string[];
  distDir: string;
  publicPath: string;
  outDir: string;
};

export type DoctorTest = { id: string; project: string; file: string; title: string; skipped: boolean };

export type DoctorListing = {
  configFile: string | undefined;
  rootDir: string;
  globalSetup: string[];
  projects: DoctorProject[];
  tests: DoctorTest[];
};

type Use = {
  browserName?: string;
  defaultBrowserType?: string;
  launchOptions?: { args?: string[] };
  niddyDistDir?: string;
  niddyPublicPath?: string;
  niddyOutDir?: string;
};

export default class DoctorReporter implements Reporter {
  printsToStdio() {
    return false;
  }

  onBegin(config: FullConfig, suite: Suite) {
    const out = process.env.NIDDY_DOCTOR_OUT;
    if (!out) return;
    const globalSetup = config.globalSetup;
    const listing: DoctorListing = {
      configFile: config.configFile,
      rootDir: config.rootDir,
      globalSetup: globalSetup === null ? [] : Array.isArray(globalSetup) ? globalSetup : [globalSetup],
      projects: config.projects.map((p) => {
        const use = p.use as Use;
        return {
          name: p.name,
          browser: use.browserName ?? use.defaultBrowserType ?? 'chromium',
          launchArgs: use.launchOptions?.args ?? [],
          // The fixture's defaults, for options the config doesn't set.
          distDir: use.niddyDistDir ?? 'dist',
          publicPath: use.niddyPublicPath ?? '/',
          outDir: use.niddyOutDir ?? '.niddy',
        };
      }),
      tests: suite.allTests().map((t) => ({
        id: t.id,
        project: t.parent.project()?.name ?? '',
        file: t.location.file,
        title: t.titlePath().slice(3).join(' › '),
        skipped: t.expectedStatus === 'skipped',
      })),
    };
    fs.writeFileSync(out, JSON.stringify(listing));
  }
}
