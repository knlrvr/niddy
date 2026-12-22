# niddy

Run the Playwright tests your change touched, and prove you skipped the rest safely.

niddy records which source files each Playwright test actually runs in the browser. From that map it picks the tests a pull request can affect, runs everything when it can't be sure, and audits the tests it skipped so every miss stays on the record.

**Status: prototype (0.x).** Expect changes between minor versions. The [repository](https://github.com/knlrvr/niddy) has the full documentation, the known limits and how it's tested.

## Requirements

- Node 22.18 or later
- `@playwright/test` 1.49 or later, with tests running in Chromium (the only browser with a coverage API)
- A build that writes source maps

## Quickstart

```sh
npm install -D niddy
```

1. **Import `test` from niddy** in each test file, in place of `@playwright/test`. With fixtures of your own, combine them: `mergeTests(myFixtures, niddy)`.

   ```ts
   import { test, expect } from 'niddy/playwright';
   ```

2. **Launch Chromium with niddy's arguments and add its global setup**, which clears the last run's records:

   ```ts
   // playwright.config.ts
   import { defineConfig, devices } from '@playwright/test';
   import { niddyChromiumArgs, niddyGlobalSetup } from 'niddy/playwright';

   export default defineConfig({
     globalSetup: niddyGlobalSetup, // already have one? use an array
     use: {
       ...devices['Desktop Chrome'],
       launchOptions: { args: niddyChromiumArgs },
     },
   });
   ```

3. **Build with source maps.** niddy reads them from `dist/` by default. For Vite, `build: { sourcemap: true }`. For Next.js, `productionBrowserSourceMaps: true`, plus `niddyDistDir: '.next'` and `niddyPublicPath: '/_next/'` in Playwright's `use` (type it with `defineConfig<NiddyOptions>()`).

4. **Run your tests, check the setup and read the map:**

   ```sh
   npx playwright test
   npx niddy doctor
   npx niddy map
   ```

## Selecting tests

On your main branch, after a full run, save the map for the commit:

```sh
npx niddy record
```

On a branch, list the tests its changes can affect, or run them:

```sh
npx niddy select --base main
npx niddy select --base main --run
```

niddy starts in shadow mode: `--run` shows the selection but runs the whole suite, so every run can be audited with `npx niddy audit --base main`. Set `mode: 'selective'` in a `niddy.config.ts` (typed with `defineConfig` from `niddy/config`) to run only the selection. Changes niddy can't see through, such as dependencies, config, global CSS or server code, run everything and say why.

In GitHub Actions, the repository's `action.yml` records maps on main, selects and reports on pull requests, and keeps the audit ledger on a `niddy-data` branch. See [In GitHub Actions](https://github.com/knlrvr/niddy#in-github-actions).

## What it stores

Which files each test ran, test titles and results. Never your source code, request bodies, cookies or storage, and URLs without their query strings. See [Privacy and security](https://github.com/knlrvr/niddy#privacy-and-security).

## License

MIT
