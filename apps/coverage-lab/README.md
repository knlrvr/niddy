# Coverage lab

A small Vite app (a tackle shop) with thirteen Playwright tests whose answers are known. Twelve move through the app a different way each: full-page navigation, client-side routes with lazy imports, a popup, an iframe, a web worker, a service worker, a reload and a back navigation. One of the service worker tests stops the worker before the end, so the right answer is a recording flagged incomplete. The thirteenth test fails on its first attempt and passes on its retry, to prove every attempt gets its own record.

`tests/expected.json` lists, by hand, the source files each test must run and must not run, and the status of each attempt. `scripts/check.mjs` compares niddy's recordings against that list, and compares each attempt's status, worker and earlier tests in the worker against Playwright's own JSON report.

The lab exists so every change to the recorder can be checked against ground truth, not against itself.

## Run it

```sh
npm install                       # from the repo root
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/coverage-lab     # one run with niddy's defaults; fails unless 13 of 13 match
npm run prove -w apps/coverage-lab  # three configurations side by side
npm run prove:parallel -w apps/coverage-lab  # three runs with fullyParallel and two workers
```

## Results

Playwright 1.66.1, Chromium 161 (headless shell), Vite 8, macOS, one worker:

| Configuration | Complete recordings |
| --- | --- |
| `naive`: one coverage read at the end of each test | 8 of 13 |
| `keep-render-document`: per-page snapshots, Chrome's RenderDocument left on | 9 of 13 |
| `snapshot`: niddy's defaults, with `niddyChromiumArgs` | 13 of 13 |

With `fullyParallel: true` and two workers (`prove:parallel`), niddy's defaults record 13 of 13, three runs in a row. Each run counts only if Playwright's report shows both worker slots in use. In these runs the slots took 5 and 9, 5 and 9, and 9 and 5 attempts, and the retried test ran in a third worker process, which Playwright starts after a failure.

The retry test passes in all three configurations. The naive configuration fails both service worker tests: it never sees the worker, and doesn't flag the test either. On the original ten navigation scenarios the results match the earlier run on Chrome for Testing 158 and Linux: 7, 6 and 10 of 10.

## What the runs showed

1. **Chrome's RenderDocument feature discards a page's coverage on navigation.** Launching Chrome with `--disable-features=RenderDocument` (exported as `niddyChromiumArgs`) keeps it. Turning off BackForwardCache or ProactivelySwapBrowsingInstance instead made no difference.
2. **Holding a navigation to read coverage first deadlocks.** Pausing a main-frame navigation with `page.route()` and then calling `Profiler.takePreciseCoverage` never returns.
3. **Same-origin popups share a V8 isolate with their opener.** Starting coverage for the popup resets the shared counters, so niddy reads every open page before starting a new one.
4. **Dedicated workers are read with best-effort coverage.** Playwright resumes new workers itself, so a worker can run before precise coverage starts.
5. **Minification blurs "executed" and "evaluated".** Small functions called once get inlined. Selection works per file on "touched" (either one), so this doesn't affect it.
6. **Service workers belong to the browser, not the page.** Page-level auto-attach never reaches them, and browser-level auto-attach only works in flatten mode, which Playwright's `CDPSession` can't address. niddy discovers each service worker in the test's context as it's created, attaches to it, and reads best-effort coverage, which keeps counts from before the attach. Playwright's own list of service workers is the safety net: one niddy didn't record flags the test incomplete. A worker the browser stops before the test ends loses its counts, and Chrome sends no event when that happens, so niddy notices when the read times out (5 s) and flags the test incomplete.

## Not covered yet

- Whether turning RenderDocument off changes how real apps behave.
- Real apps: server-rendered Next.js pages, large Vite apps, monorepos.
- Cross-origin iframes and shared workers.
- A popup the test closes with `popup.close()`. It's flagged `incomplete`, never silently dropped.
- Firefox and WebKit. The coverage APIs are Chromium-only.
