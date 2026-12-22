import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';

// The event recording suite (tests/events), apart from the coverage scenarios so their counts
// stay as they are. Its records go to .niddy/runs/events (NIDDY_RUN=events, set by the script);
// scripts/check-events.mjs checks them.
export default defineConfig({
  testDir: 'tests/events',
  globalSetup: niddyGlobalSetup,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    // Neither the machine's nor a common one, so the check knows the browser's came through.
    timezoneId: 'Asia/Dhaka',
    locale: 'fr-CA',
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
