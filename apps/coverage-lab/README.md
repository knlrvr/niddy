# Coverage lab

A small Vite app (a tackle shop) with eleven Playwright tests whose answers are known. Ten move through the app a different way each: full-page navigation, client-side routes with lazy imports, a popup, an iframe, a web worker, a reload and a back navigation. The eleventh fails on its first attempt and passes on its retry, to prove every attempt gets its own record.

`tests/expected.json` lists, by hand, the source files each test must run and must not run, and the status of each attempt. `scripts/check.mjs` compares niddy's recordings against that list, and compares each attempt's status, worker and earlier tests in the worker against Playwright's own JSON report.

The lab exists so every change to the recorder can be checked against ground truth, not against itself.

## Run it

```sh
npm install                       # from the repo root
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/coverage-lab     # one run with niddy's defaults; fails unless 11 of 11 are complete
npm run prove -w apps/coverage-lab  # three configurations side by side
npm run prove:parallel -w apps/coverage-lab  # three runs with fullyParallel and two workers
```

## Results

Playwright 1.66.1, Chromium 161 (headless shell), Vite 8, macOS, one worker:

| Configuration | Complete recordings |
| --- | --- |
| `naive`: one coverage read at the end of each test | 8 of 11 |
| `keep-render-document`: per-page snapshots, Chrome's RenderDocument left on | 7 of 11 |
| `snapshot`: niddy's defaults, with `niddyChromiumArgs` | 11 of 11 |

With `fullyParallel: true` and two workers (`prove:parallel`), niddy's defaults record 11 of 11, three runs in a row. Each run counts only if Playwright's report shows both worker slots in use. In these runs the slots took 7 and 5, 6 and 6, and 7 and 5 attempts, and the retried test ran in a third worker process, which Playwright starts after a failure.

The retry test passes in all three configurations. On the ten navigation scenarios the results match the earlier run on Chrome for Testing 158 and Linux: 7, 6 and 10 of 10.

## What the runs showed

1. **Chrome's RenderDocument feature discards a page's coverage on navigation.** Launching Chrome with `--disable-features=RenderDocument` (exported as `niddyChromiumArgs`) keeps it. Turning off BackForwardCache or ProactivelySwapBrowsingInstance instead made no difference.
2. **Holding a navigation to read coverage first deadlocks.** Pausing a main-frame navigation with `page.route()` and then calling `Profiler.takePreciseCoverage` never returns.
3. **Same-origin popups share a V8 isolate with their opener.** Starting coverage for the popup resets the shared counters, so niddy reads every open page before starting a new one.
4. **Dedicated workers are read with best-effort coverage.** Playwright resumes new workers itself, so a worker can run before precise coverage starts.
5. **Minification blurs "executed" and "evaluated".** Small functions called once get inlined. Selection works per file on "touched" (either one), so this doesn't affect it.

## Not covered yet

- Whether turning RenderDocument off changes how real apps behave.
- Real apps: server-rendered Next.js pages, large Vite apps, monorepos.
- Cross-origin iframes, service workers and shared workers.
- A popup the test closes with `popup.close()`. It's flagged `incomplete`, never silently dropped.
- Firefox and WebKit. The coverage APIs are Chromium-only.
