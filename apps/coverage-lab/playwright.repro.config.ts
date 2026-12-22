import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';

// The repro check's coin flip (tests/repro), run by `niddy flake repro` from scripts/check-repro.mjs.
// Event recording is off here: repro must turn it on by itself.
export default defineConfig({
  testDir: 'tests/repro',
  globalSetup: niddyGlobalSetup,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    launchOptions: {
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      args: niddyChromiumArgs,
    },
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --bypass-lock',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
