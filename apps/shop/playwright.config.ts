import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup, type NiddyOptions } from 'niddy/playwright';

// NIDDY_KEEP_RENDER_DOCUMENT=1 leaves Chrome's RenderDocument feature on, for comparisons.
const keepRenderDocument = process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1';
const runName = process.env.NIDDY_RUN ?? process.env.NIDDY_MODE ?? 'snapshot';

export default defineConfig<NiddyOptions>({
  testDir: 'tests',
  // The planted flakes run on their own: playwright.flaky.config.ts.
  testIgnore: 'flaky/**',
  // Clears this run's records from earlier runs, so .niddy only holds the latest attempts.
  globalSetup: niddyGlobalSetup,
  fullyParallel: true,
  retries: 0,
  // scripts/check.mjs reads Playwright's own report to confirm every test was recorded.
  reporter: [['list'], ['json', { outputFile: `.niddy/playwright/${runName}.json` }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4180',
    // Next.js builds to .next and serves its browser chunks under /_next/.
    niddyDistDir: '.next',
    niddyPublicPath: '/_next/',
    launchOptions: {
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: keepRenderDocument ? [] : niddyChromiumArgs,
    },
  },
  projects: [
    // Signs in once and saves the session to playwright/.auth/, for the tests that need an account.
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    { name: 'chromium', dependencies: ['setup'] },
  ],
  webServer: {
    command: 'npx next start --port 4180',
    url: 'http://localhost:4180',
    reuseExistingServer: !process.env.CI,
  },
});
