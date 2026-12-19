import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';

// NIDDY_KEEP_RENDER_DOCUMENT=1 leaves Chrome's RenderDocument feature on, to compare the suite's
// results with and without niddy's launch argument (see the coverage lab's compare:render-document).
const keepRenderDocument = process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1';

export default defineConfig({
  testDir: 'tests',
  // Clears this run's records from earlier runs, so .niddy only holds the latest attempts.
  globalSetup: niddyGlobalSetup,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4174',
    launchOptions: {
      // CHROME_PATH lets you use an installed Chrome when Playwright's download isn't available.
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: keepRenderDocument ? [] : niddyChromiumArgs,
    },
  },
  webServer: {
    command: 'npx vite preview --port 4174 --strictPort --bypass-lock',
    url: 'http://localhost:4174',
    reuseExistingServer: !process.env.CI,
  },
});
