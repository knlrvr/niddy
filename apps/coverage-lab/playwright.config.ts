import { defineConfig, devices } from '@playwright/test';
import { niddyChromiumArgs } from 'niddy/playwright';

// NIDDY_KEEP_RENDER_DOCUMENT=1 leaves Chrome's RenderDocument feature on, to show the coverage
// niddy loses without its launch argument.
const keepRenderDocument = process.env.NIDDY_KEEP_RENDER_DOCUMENT === '1';

export default defineConfig({
  testDir: 'tests',
  // One worker keeps the lab deterministic; parallel workers are a later experiment.
  workers: 1,
  retries: 0,
  reporter: [['list']],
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
