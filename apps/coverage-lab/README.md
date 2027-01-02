# Coverage lab

A small Vite app (a tackle shop) with thirty-six Playwright tests whose answers are known. Thirty-one move through the app a different way each: full-page navigation, client-side routes with lazy imports, popups that close themselves or that the test closes, same-origin, cross-origin and cross-site iframes, web workers, shared workers, a service worker, a reload and a back navigation. Three of them need coverage niddy can't read or trace (a web worker that loads more code and is then terminated, one whose code the page puts together as it runs, an iframe removed by the page), so the right answer is a recording flagged incomplete. One test fails on its first attempt and passes on its retry, to prove every attempt gets its own record. Four use pages that don't come from the test's own `page` fixture: a serial group shares one page made in `beforeAll` (`tests/shared-page.spec.ts`), and a test makes and closes a context of its own.

A second preview server on port 4175 serves the cross-origin frames: as `localhost:4175` (another origin, same site) and as `127.0.0.1:4175` (another site). `tests/site-isolation.spec.ts` runs its tests with `--site-per-process`, as desktop Chrome does, so the cross-site frame gets a process of its own.

`tests/expected.json` lists, by hand, the source files each test must run and must not run, and the status of each attempt. Each test waits for whatever its must-run files put on the page: otherwise, on a slow machine, the test can end before that code runs, and a recording without it is right. `scripts/check.mjs` compares niddy's recordings against that list, and compares each attempt's status, worker and earlier tests in the worker against Playwright's own JSON report. It also scans every record for source code, which niddy must never store, and fails if it finds a line of any recorded file. The home page also loads `public/beacon.js`, a script with no source map, from a URL with a key in its query string, as a third-party script might: the check fails unless records list it as unmapped and none holds the key.

A separate suite, `tests/events` (run by `playwright.events.config.ts` after the scenarios), checks event recording. Its account page (`events.html`) plants a fake secret everywhere a recording could pick one up: a cookie and storage it sets itself, a cookie and storage value the test starts with, a query string, an `Authorization` header, the console, a page error and a typed password. `scripts/check-events.mjs` fails unless the recording holds the expected actions, requests, responses, console message, page error and cookie and storage flags, keeps only the allowlisted headers and the one named body, holds the browser's time zone and locale (the suite sets `Asia/Dhaka` and `fr-CA`) and the record's environment, and holds none of the secrets, nor the machine's host or user name, and that normalized (`src/flake/normalize.ts`) its events have the keys Explain lines runs up by, with the `test.step` around the checkout recorded and opening a window of its own. A second test with recording off must leave no events file.

`scripts/check-repro.mjs` runs `niddy flake repro` on a coin flip (`tests/repro`, with `playwright.repro.config.ts`, which leaves event recording off) under `--cpu 2 --latency 80`. It fails unless repro stops once it has 3 passing and 3 failing runs, puts every batch in the manifest as a run folder of its own with its stress, every record says that stress and has an event recording, the page's own request took at least the added 80 ms, a second invocation under the same stress adds nothing, one under no stress starts from zero, and `niddy flake explain` compares exactly the runs repro collected.

The lab exists so every change to the recorder can be checked against ground truth, not against itself. `npm run budget` shows what recording adds to its suite time, but doesn't hold it to the target, since its cases are the recorder's worst on purpose.

## Run it

```sh
npm install                       # from the repo root (also builds niddy)
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/coverage-lab     # one run with niddy's defaults; fails unless 36 of 36 match, then the events and repro checks
npm run events:check -w apps/coverage-lab  # the event recording suite on its own
npm run repro:check -w apps/coverage-lab   # niddy flake repro on a coin flip
npm run prove -w apps/coverage-lab  # three configurations side by side
npm run prove:parallel -w apps/coverage-lab  # three runs with fullyParallel and two workers
npm run compare:render-document -w apps/coverage-lab  # site and lab suites, RenderDocument off and on
```

## Results

Playwright 1.66.1, Chromium 161 (headless shell), Vite 8, macOS, one worker:

| Configuration | Complete recordings |
| --- | --- |
| `naive`: one coverage read at the end of each test | 10 of 36 |
| `keep-render-document`: per-page snapshots, Chrome's RenderDocument left on | 29 of 36 |
| `snapshot`: niddy's defaults, with `niddyChromiumArgs` | 36 of 36 |

With `fullyParallel: true` and two workers (`prove:parallel`), niddy's defaults record 36 of 36, three runs in a row. Each run counts only if Playwright's report shows both worker slots in use. The retried test runs in a third worker process, which Playwright starts after a failure. The serial group stays in one worker, as Playwright runs it.

The retry test passes in all three configurations. The naive configuration fails all three service worker tests, all three out-of-process iframe tests and all four tests on pages outside the test's own context: it never sees them, and doesn't flag the test either. With RenderDocument left on, those four pass: they don't depend on it. Iframes that share the page's process pass in every configuration. On the original ten navigation scenarios the results match the earlier run on Chrome for Testing 158 and Linux: 7, 6 and 10 of 10.

## What the runs showed

1. **Chrome's RenderDocument feature discards a page's coverage on navigation.** Launching Chrome with `--disable-features=RenderDocument` (exported as `niddyChromiumArgs`) keeps it. Turning off BackForwardCache or ProactivelySwapBrowsingInstance instead made no difference.
2. **A page answers nothing while its navigation is held.** Pausing a main-frame navigation (with `page.route()`, or CDP `Fetch`) and then calling `Profiler.takePreciseCoverage` on the page never returns. Its out-of-process iframes do answer, which is what finding 7 relies on.
3. **Same-origin popups share a V8 isolate with their opener.** Starting coverage for the popup resets the shared counters, so niddy reads every open page before starting a new one.
4. **Dedicated workers are read with best-effort coverage.** Playwright resumes new workers itself, so a worker can run before precise coverage starts. A navigation ends the page's workers before Playwright's request event can get a read in, and the record used to lose their files and still look complete. So once a page has a worker, niddy holds each main-frame document request until the worker is read (60 of 60 on four workers), for at most a second: one busy computing can't answer. A worker that closes unread, because the page terminated it or it was busy, is made up for from its source map, as below. If its script can load others (an import, or `importScripts`), that isn't enough to go on, and the test is flagged incomplete.

   Best-effort coverage also forgets. After a garbage collection, a classic worker's coverage no longer lists code that ran once, as it started, so a file of constants went missing from a record that looked complete. Starting precise coverage once attached is no way out: it drops what already ran. So every project file built into a web or service worker counts as loaded, and its coverage only tells which functions ran (`tests/worker-gc.spec.ts`).

   A worker made from a blob has no script in the build, so its coverage can't be mapped. niddy turns the debugger on in such a worker just until Chrome reports its script: the map it names, if any, and its text. Vite's `?worker&inline` names a map in the build, whose project files count as loaded. Text that sits in one of the page's scripts where the source map says `node_modules` is a library's, with no project file to miss. Any other flags the test incomplete (`tests/inline-worker.spec.ts`).
5. **Minification blurs "executed" and "evaluated".** Small functions called once get inlined. Selection works per file on "touched" (either one), so this doesn't affect it.
6. **Service workers belong to the browser, not the page.** Page-level auto-attach never reaches them, and browser-level auto-attach only works in flatten mode, which Playwright's `CDPSession` can't address. niddy discovers each service worker in the test's context as it's created, attaches to it, and reads best-effort coverage, which keeps counts from before the attach. Playwright's own list of service workers is the safety net: one niddy didn't record counts as lost. A worker the browser stops before the test ends loses its counts too, and Chrome sends no event when that happens. niddy used to notice only when the read timed out after 5 s. Now it asks Chrome which workers are still there before each read, and makes up for a lost one from its source map, as in finding 4.

   Shared workers belong to the browser too, but niddy only notes that one ran, and makes up for it from its source map. Attaching to one breaks the app: a page that reloads while a debugger is attached to its shared worker never hears from that worker again, even if nothing is sent to it. The lab missed this at first, and a real app's multi-tab tests timed out (`tests/shared-worker.spec.ts`).

7. **Cross-site iframes share the page's process unless site isolation is on.** Under Playwright's default launch, a cross-origin or cross-site frame runs in the page's process, and the page's coverage already includes it. With `--site-per-process`, as in desktop Chrome, a cross-site frame is an out-of-process iframe: a V8 isolate of its own, which the page's coverage never includes. Without changes it was silently missed. niddy now attaches to each one paused, starts precise coverage before its scripts run, and reads it at every snapshot. A page's navigation tears the frame down as soon as the new document commits, which beat Playwright's request event 19 times in 20 on four workers. So once a page has an out-of-process iframe, niddy holds each main-frame document request in the browser until the frames are read: 20 of 20. A frame that goes away any other way (removed by script, or navigated to another site) after its last read flags the test incomplete.

8. **A page the test closes is read first.** niddy wraps `close()` on each page it records, so `popup.close()` and `page.close()` read the page's coverage before Playwright closes it. A same-origin popup shares its opener's isolate, so the opener's reads already include what it ran; a cross-site popup opened with `noopener` runs in a process of its own, and only that read sees its code.

9. **Pages outside the test's own context are recorded too.** A serial group often shares one page made in `beforeAll`, and a test or fixture can make its own context with `browser.newContext()`. niddy used to record only the test's own context, so those tests had empty records that looked complete. niddy now wraps `browser.newContext()` for the worker (Playwright's `browser.newPage()` goes through it too). Each context made outside the test's own is recorded from its first page for as long as it's open. Every test's record takes what ran in those contexts since the previous test ended, so a `beforeAll` hook's work goes to the first test after it. `context.close()` reads the pages first, as `page.close()` does.

## Does turning off RenderDocument change app behavior?

niddy needs Chrome's RenderDocument feature off, so tests run in a slightly different Chrome than users have. `compare:render-document` runs the site suite and this lab's suite three times with `niddyChromiumArgs` and three times without, and compares Playwright's own result for every test (not niddy's coverage). It writes `.niddy/render-document.md`, and exits 1 if any test differs.

Chrome 161.0.8219.4 (headless shell), Playwright 1.66.1, macOS 27.3 on arm64:

| Suite | Tests | Same result, off and on |
| --- | --- | --- |
| site | 16 | 16 |
| lab | 36 | 36 |

No test behaved differently (run again with the web worker tests added). The retried lab test failed then passed in every round of both configurations, as designed. The switch did take effect: with RenderDocument on, the site's "quickstart is one click from the landing page, and back" test loses `src/docs.ts` from its record.

This only covers these two small Vite apps in the headless shell. It says nothing yet about larger apps or headed Chrome; the storefront is the next place to run it.

## Not covered yet

- Whether turning RenderDocument off changes how larger apps behave, or headed Chrome. The two suites here show no difference.
- Large Vite apps and monorepos. The Next.js storefront in `apps/shop` is the first real framework.
- Workers or iframes nested inside an out-of-process iframe.
- Removing the navigation hold doesn't fail the lab reliably: the race it fixes is lost most often under load. The 20-repeat stress run above is the check.
- A page closed some other way mid-test, such as by `context.close()` or a crash. It's flagged `incomplete`, never silently dropped.
- Firefox and WebKit. The coverage APIs are Chromium-only.
