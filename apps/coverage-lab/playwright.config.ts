import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';

// NIDDY_KEEP_RENDER_DOCUMENT=1 leaves Chrome's RenderDocument feature on, to show the coverage
// niddy loses without its launch argument.
const keepRenderDocument = process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1';
// Playwright's own report of every attempt (status, worker, start time) is the ground truth that
// scripts/check.mjs compares niddy's records against. Named like niddy's run folder.
const runName = process.env.NIDDY_RUN ?? process.env.NIDDY_MODE ?? 'snapshot';
// NIDDY_LAB_PARALLEL=1 runs every test in parallel on two workers (npm run prove:parallel).
const parallel = process.env.NIDDY_LAB_PARALLEL === '1';

export default defineConfig({
  testDir: 'tests',
  // Clears this run's records from earlier runs, so .niddy only holds the latest attempts.
  globalSetup: niddyGlobalSetup,
  // One worker keeps the default run deterministic. The parallel proof uses two, with every test
  // free to land on either.
  fullyParallel: parallel,
  workers: parallel ? 2 : 1,
  // No retries, except in the one test that fails on purpose to prove retries are recorded.
  retries: 0,
  reporter: [['list'], ['json', { outputFile: `.niddy/playwright/${runName}.json` }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    launchOptions: {
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: keepRenderDocument ? [] : niddyChromiumArgs,
    },
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --bypass-lock',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
