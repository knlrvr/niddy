<p align="center">
  <img src="https://raw.githubusercontent.com/knlrvr/niddy/main/niddy.png" alt="niddy" width="720">
</p>

<p align="center">
  <strong>Run the Playwright tests your change touched. Prove you skipped the rest safely. Explain the ones that flake.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/niddy"><img src="https://img.shields.io/npm/v/niddy?color=e0622f" alt="npm version"></a>
  <a href="https://github.com/knlrvr/niddy/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.18-brightgreen" alt="Node 22.18 or later">
  <img src="https://img.shields.io/badge/playwright-%E2%89%A51.61-2EAD33" alt="Playwright 1.61 or later">
</p>

---

niddy records which of your source files each Playwright test actually runs in the browser. From that map it:

- **Selects** the tests a pull request can affect, plus what they depend on, and runs everything when it can't be sure.
- **Audits** full runs against what it would have skipped, so every miss stays on the record.
- **Explains** flaky tests: it reruns one until it has passing and failing runs, then tells you what most likely separates them, and how strong the evidence is.

No hosted service, no account. Everything lives in your repository and your CI.

> **Status: prototype (0.x).** Expect changes between minor versions. The [repository](https://github.com/knlrvr/niddy) has the full documentation, the known limits and how niddy is tested.

## Requirements

- Node 22.18 or later
- `@playwright/test` 1.61 or later, with tests running in Chromium (the only browser with a coverage API)
- A build that writes source maps

## Quickstart

```sh
npm install -D niddy
```

**1. Import `test` from niddy** in each test file, in place of `@playwright/test`. With fixtures of your own, combine them with `mergeTests(myFixtures, niddy)`.

```ts
import { test, expect } from 'niddy/playwright';
```

**2. Launch Chromium with niddy's arguments and add its global setup**, which clears the last run's records:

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

**3. Build with source maps.** niddy reads them from `dist/` by default.

| Bundler | Setting |
|---|---|
| Vite | `build: { sourcemap: true }` |
| Next.js | `productionBrowserSourceMaps: true`, plus `niddyDistDir: '.next'` and `niddyPublicPath: '/_next/'` in Playwright's `use` (typed with `defineConfig<NiddyOptions>()`) |

**4. Run your tests, check the setup and read the map:**

```sh
npx playwright test
npx niddy doctor
npx niddy map
```

## Select tests

```sh
npx niddy record                    # on main, after a full run: save the map for the commit
npx niddy select --base main        # on a branch: the tests its changes can affect, with reasons
npx niddy select --base main --run  # ...and run them
```

niddy starts in **shadow mode**: `--run` shows the pick but runs the whole suite, so every run can be audited. Set `mode: 'selective'` in a `niddy.config.ts` (typed with `defineConfig` from `niddy/config`) to run only the pick. Changes niddy can't see through, such as dependencies, config, global CSS or server code, run everything and say why.

## Audit the selection

```sh
npx niddy audit --base main         # after a full run
```

Each audit logs what selection would have skipped, and any failure in it, to an append-only ledger. Misses are labelled likely flaky, likely regression or unclear, and every audit prints a 95% upper bound on the miss rate. `select --report report.md` (or `.html`) writes it all up for the pull request.

## Explain flaky tests

```sh
npx niddy flake repro   "checkout pays by card"                  # rerun until it has passing and failing runs
npx niddy flake explain "checkout pays by card" --html why.html  # what separates them, and how strongly
npx niddy flake verify  "checkout pays by card"                  # delay the response it names: does it fail more?
npx niddy flake clusters                                         # flaky tests grouped by their explanation
```

```
Most likely explanation (strong): click button "Reserve" before response GET /api/member.
Evidence: 15 of 15 failing runs, 0 of 15 passing runs. q = 3.5e-7; holds in 3 of 3 batches; 5 linked facts.
```

Environments (time zone, runner, build and more) are compared first. Each explanation is tested with Fisher's exact test and a Benjamini–Hochberg correction, and labelled *strong*, *suggestive* or *not enough evidence*. niddy says "most likely explanation", never "root cause". See [Explaining flaky tests](https://github.com/knlrvr/niddy#explaining-flaky-tests).

## In GitHub Actions

The repository's `action.yml` records maps on main, selects and reports on pull requests, and keeps the audit ledger on a `niddy-data` branch. See [In GitHub Actions](https://github.com/knlrvr/niddy#in-github-actions).

## What it stores

Which files each test ran, test titles and results. Never your source code, and URLs without their query strings. Event recording, for flaky tests, is opt-in and redacted before it's written: cookie and storage values and typed text are never kept. See [Privacy and security](https://github.com/knlrvr/niddy#privacy-and-security).

## License

[MIT](https://github.com/knlrvr/niddy/blob/main/LICENSE)
