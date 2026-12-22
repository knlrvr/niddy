import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup, type NiddyOptions } from 'niddy/playwright';

// The flaky storefront's suite: tests/flaky, which only exists once the patches in flakes/ are
// applied (scripts/flakes.mjs does that in a throwaway clone). Two workers, every test in
// parallel, no retries, and event recording on, as Explain needs.
const runName = process.env.NIDDY_RUN ?? 'flaky';

export default defineConfig<NiddyOptions>({
  testDir: 'tests/flaky',
  globalSetup: niddyGlobalSetup,
  fullyParallel: true,
  workers: 2,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: `.niddy/playwright/${runName}.json` }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4180',
    niddyDistDir: '.next',
    niddyPublicPath: '/_next/',
    niddyEvents: true,
    launchOptions: {
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: niddyChromiumArgs,
    },
  },
  webServer: {
    command: 'npx next start --port 4180',
    url: 'http://localhost:4180',
    reuseExistingServer: !process.env.CI,
  },
});
