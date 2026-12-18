# Coverage lab

A small Vite app (a tackle shop) with ten Playwright tests whose answers are known. Each test moves through the app a different way: full-page navigation, client-side routes with lazy imports, a popup, an iframe, a web worker, a reload and a back navigation. `tests/expected.json` lists, by hand, the source files each test must run and must not run. `scripts/check.mjs` compares niddy's recordings against that list.

The lab exists so every change to the recorder can be checked against ground truth, not against itself.

## Run it

```sh
npm install                       # from the repo root
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/coverage-lab     # one run with niddy's defaults; fails unless 10 of 10 are complete
npm run prove -w apps/coverage-lab  # three configurations side by side
```

## Results

Playwright 1.66.1, Chrome for Testing 158, Vite 8, Linux, one worker:

| Configuration | Complete recordings |
| --- | --- |
| `naive`: one coverage read at the end of each test | 7 of 10 |
| `keep-render-document`: per-page snapshots, Chrome's RenderDocument left on | 6 of 10 |
| `snapshot`: niddy's defaults, with `niddyChromiumArgs` | 10 of 10 |

## What the runs showed

1. **Chrome's RenderDocument feature discards a page's coverage on navigation.** Launching Chrome with `--disable-features=RenderDocument` (exported as `niddyChromiumArgs`) keeps it. Turning off BackForwardCache or ProactivelySwapBrowsingInstance instead made no difference.
2. **Holding a navigation to read coverage first deadlocks.** Pausing a main-frame navigation with `page.route()` and then calling `Profiler.takePreciseCoverage` never returns.
3. **Same-origin popups share a V8 isolate with their opener.** Starting coverage for the popup resets the shared counters, so niddy reads every open page before starting a new one.
4. **Dedicated workers are read with best-effort coverage.** Playwright resumes new workers itself, so a worker can run before precise coverage starts.
5. **Minification blurs "executed" and "evaluated".** Small functions called once get inlined. Selection works per file on "touched" (either one), so this doesn't affect it.

## Not covered yet

- Whether turning RenderDocument off changes how real apps behave.
- Real apps: server-rendered Next.js pages, large Vite apps, monorepos.
- Parallel workers and retries.
- Cross-origin iframes, service workers and shared workers.
- A popup the test closes with `popup.close()`. It's flagged `incomplete`, never silently dropped.
- Firefox and WebKit. The coverage APIs are Chromium-only.
