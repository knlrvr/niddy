# Tackle shop storefront

A Next.js storefront for a made-up tackle shop: App Router, production builds with Turbopack (Next's default), and `productionBrowserSourceMaps: true`. It's where niddy meets a real framework, and later the target for fault injection.

22 page routes and 6 API routes: home, categories, products, brands, deals, search, guides, stores, compare, wishlist, cart, checkout, gift cards, contact, FAQ, trip planner, returns, and a signed-in account area (login, overview, past orders). The header and footer are server components; each route has client components of its own, 42 browser files in all. State lives in `localStorage` (cart, wishlist, compare, followed brands), in a cookie (the session), and in server memory (return requests). Code loads late in two ways: `import()` on click (the reel size guide) and `next/dynamic` (the trip planner's tide chart).

## The suite

85 tests in 19 files, each covering a different part of the app, plus the patterns later tasks need:

- **Test helpers** (`tests/helpers.ts`): products, storage seeding, the saved session, and an add-to-cart shortcut.
- **A setup project** (`tests/auth.setup.ts`) signs in once and saves the session; `account.spec.ts` starts every test from it.
- **Two `test.describe.serial` groups.** In `returns.spec.ts` the second test looks up the return the first one created, through the server. In `cart.spec.ts` the tests share one page made in `beforeAll`: the first adds a rod to the cart, the second opens the cart on the same page.
- **A file with `beforeAll`** (`catalog.spec.ts`) reads the catalog API once, and its tests check pages against it.
- **Fixed clocks** (`page.clock`) for the deals countdown and the 30-day return window.

19 tests have hand-written expected answers in `tests/expected.json`; the rest are checked for a complete recording. `npx niddy map` after a run shows every browser file run by at least one test.

## Run it

```sh
npm install                       # from the repo root (also builds niddy)
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/shop             # build, run the suite, check every recording and a selection
npm run swatch -w apps/shop       # after the suite: rewrite the site's swatch from this run
npm run faults -w apps/shop       # inject each fault in faults/ and check selection picks the tests that catch it
npm run flakes -w apps/shop       # build the flaky storefront and check each planted flake both passes and fails
npm run explain:check -w apps/shop  # reproduce and explain each planted flake: 5 of 6 explained as planted, none wrongly at strong, the noise test not at all
```

`scripts/check.mjs` fails unless every attempt in Playwright's report has a complete recording with at least one source file, and every test in `tests/expected.json` ran exactly the files listed there. The expected answers cover browser code only: server components and `src/lib/catalog.ts` never reach the browser.

`scripts/check-select.mjs` then makes twelve pull requests in a throwaway clone at HEAD, after saving the run's map as HEAD's, and runs `niddy select --base HEAD` on each. Changing the free-shipping threshold in `src/lib/totals.ts` must select exactly the tests whose records touched that file, including every test `tests/expected.json` says must touch it, plus the home page test, tagged `@smoke` so it always runs, and what those tests depend on (below). Editing only this README must select the `@smoke` test and the `setup` project, nothing else. Editing the API route `src/app/api/products/route.ts` must run everything, by the `server-code` rule. Moving the free-shipping threshold into a new file that `src/lib/totals.ts` imports must select the same tests as the first change, linked through `totals.ts`. Editing `tests/helpers.ts` must run every test file that imports it. Changing `src/lib/returns.ts`, which only the first test of the serial group "a return, start to finish" touched, must run the whole group, and changing `src/components/size-guide-button.tsx`, which only one test in `tests/catalog.spec.ts` touched, must run that whole file, for its `beforeAll`. Every selection that runs a `chromium` test must also run the `setup` project it depends on, and `tests/cart.spec.ts` runs whole whenever one of its tests is selected, for its hooks. Editing `next.config.ts` must run everything because the build no longer matches the map's, naming `next.config.ts`; every other pull request must keep the map, since its build, lockfile and versions still match. The last two run with a config, written only in the clone, that adds Firefox and WebKit projects (selection only lists the suite, so neither browser is installed): changing the cart total must run the same tests as before and each of the Chromium ones in both browsers, and adding a `navigator.userAgent` check to `src/lib/totals.ts` must run every test in both. Changing `src/lib/money.ts`, which the map knows from client components but server pages also import to render prices, must run everything, by the `server-code` rule. Editing only this README on a pull request labelled `niddy: run-all` must run everything, by the `override` rule; the check clears any real pull request's title and labels from the environment so they can't leak in. The expected answers come from the records and a plain reading of the test files, not from niddy. Both scripts make their pull requests through `scripts/pull-requests.mjs`.

`scripts/swatch-data.mjs` turns this suite into the site's landing-page swatch (`apps/site/src/swatch/data.ts`): one stitch per test of the last run, and for five pretend changes (`src/lib/totals.ts`, `src/lib/local-list.ts`, `src/components/size-guide-button.tsx`, the lockfile and the README), the tests `niddy select` picked and an explanation built from its reasons. The suite runs it with `--check`, which fails if the file no longer matches, so the site's numbers stay true; `npm run swatch -w apps/shop` rewrites it.

## Fault injection

`scripts/faults.mjs` proves selection safe the hard way. Each file in `faults/` is a patch that breaks something, with what it breaks written above the diff. In a throwaway clone at HEAD, the harness builds the storefront and runs its whole suite, which must pass, and saves that run as HEAD's map. Then, for each fault, it applies the patch, builds, runs the whole suite again, and runs `niddy select --base HEAD`: every test that failed must be among the tests niddy selected. A fault no test catches is logged as undetectable and not counted, and one that breaks the build, or keeps the server from starting, is caught before any test runs. The harness checks itself as well: with one catching test taken out of niddy's selection, its verdict must turn into a miss.

A fault counts as caught by a narrow selection only when niddy would run fewer tests than the whole suite; a fault caught because niddy runs everything is still safe, but it says nothing about how well selection narrows, so the table shows how many tests niddy would run and the summary counts the two apart. It prints a table and writes `.niddy/faults/results.json`, and exits 1 on a miss or on a patch that no longer applies. It stops if a fault's suite doesn't run in full, such as when another server holds the port, since a run with no tests would read as undetectable; `-- --write` also writes the table to [`faults/RESULTS.md`](faults/RESULTS.md), the copy kept in the repo. Next.js won't build from a `node_modules` linked in from outside the clone, so the clone gets a copy-on-write (macOS) or hard-linked (Linux) copy. The whole catalogue takes about ten minutes, so CI runs it weekly, on demand, and on pull requests that change selection, recording, the catalogue, the harness or the storefront tests (`.github/workflows/faults.yml`), with the table in the run's summary.

The catalogue has 44 faults: utilities, shared components, the API client (`src/lib/api.ts`), server data and an API route, config, CSS modules (the FAQ accordion's and the quantity stepper's), and renamed, new and deleted files. An undetectable fault is a gap in the storefront's suite, not in niddy. One stays on purpose, so the harness's undetectable path keeps running: free shipping from $150 slips past the only free-shipping test, whose cart is $189. The other seven a run once found were closed by tightening tests (a two-word search whose words match different products, a countdown read after the sale ends, a 16-character contact message, a return 20 days after delivery, the stepper's limits, removing a cart line that isn't the first).

Its first full run found a real miss. `src/lib/money.ts` is in the map from the client components that format prices, but server pages import it too, and two tests that read server-rendered prices weren't in the map. niddy now runs everything when server code imports a file the map knows, other than through a `'use client'` module, and `scripts/check-select.mjs` keeps a case for it. The latest run is clean: 42 of 42 counted faults had every catching test selected, 30 of them by a selection narrower than the suite (a median of 10 of 85 tests) and 12 because niddy ran everything; 1 is undetectable, and one (`next-base-path`) keeps the server from starting, so no test runs at all.

## Planted flakes

Explain needs flaky tests whose cause is known. `flakes/` holds six, as patches like the fault catalogue's, and a seventh, `noise`, a test that fails at random with nothing in its runs to tell why. Each adds its own page, API route or test, so the main suite never sees them, and says above its diff what goes wrong, its kind, the test it makes flaky, the signature Explain's top hypothesis should have (`none` for the noise test) and any flags `flake repro` needs (`--whole-file` for `leftover-state`). Applied together, they make the flaky storefront:

| Flake | What goes wrong |
| --- | --- |
| `api-race` | The staff picks page fetches the all-year and the saved-season picks at once, and whichever answers last wins |
| `slow-response` | The in-store stock API takes 0.3 to 1.3 s, and the test waits 1 s |
| `click-before-ready` | The Reserve button is enabled from the first paint, but the server reserves only for a browser with the cookie the membership API (0 to 120 ms) sets |
| `leftover-state` | Each worker has its own test database (an `x-test-db` header). One test saves a trip draft and clears it in `afterEach` without waiting; the next expects none |
| `time-zone` | A dispatch day sent as `2026-12-23` is read as UTC midnight and shown in the browser's time zone, the day before anywhere west of UTC. Each worker gets a random time zone, as runners in different places would |
| `animation` | The test reads the Apply button's position while its dialog is still rising, waits for a checkbox (which waits for the dialog to stop), then clicks where the button was |
| `noise` | Not a flake with a cause: the questions page loads the same every time, and the test fails at random at the end |

`scripts/flakes.mjs` builds the flaky storefront in a throwaway clone at HEAD (`scripts/flaky-shop.mjs`) and runs `tests/flaky` 20 times (`--repeat N`) with `playwright.flaky.config.ts`: two workers, every test in parallel, no retries, event recording on. Every planted test must both pass and fail, and a test that isn't planted must always pass. `--write` keeps the table in [`flakes/RESULTS.md`](flakes/RESULTS.md); `--keep <dir>` leaves the clone with its records and event recordings. In seven runs in a row, each planted test failed 5 to 14 times in 20, and the test that isn't planted never failed. CI runs it weekly and on pull requests that change niddy, the tests or the flakes.

`scripts/explain-check.mjs` validates Explain on them. It builds the flaky storefront with the working tree's niddy, committed or not, reruns each planted test with `niddy flake repro` until it has 10 passing and 10 failing runs, and explains it. At least 5 of the 6 planted flakes must have the expected signature first, labelled strong; none may lead with any other explanation labelled strong (naming only some of the planted time zones is incomplete, not wrong); and the noise test must get no explanation, nothing at suggestive or above. CI runs it on every push and pull request. `--write` keeps the table in [`flakes/EXPLAINED.md`](flakes/EXPLAINED.md).

## Overhead

```sh
npm run overhead -w apps/shop     # build, one warm-up, then 5 runs off and 5 on, alternating
```

It writes `.niddy/overhead.md` with the median and range of the suite's wall time and the summed test time. Pass a number to change the run count. On an Apple M4 (10 CPUs, Chrome 161, Node 22), 85 attempts per run:

| Measure | Off | On | Overhead |
| --- | --- | --- | --- |
| Suite wall time | 6.66 s (6.19 to 7.41) | 7.22 s (6.77 to 8.71) | +8.4% |
| Total test time | 23.47 s (21.49 to 26.75) | 25.90 s (24.31 to 32.82) | +10% |

Those are 15 runs each way. Five can land a few points off either way, so use more before trusting a small change. `npm run budget` from the repo root measures the same way on this app, the site and the coverage lab, along with selection time, map size and report time.

The first measurement was +46% wall time. Three changes brought it down:

- **Source maps are read once per worker,** not once per test, and again only if a build changes them. Maps with no project source in them, like Next's own chunks, aren't decoded at all.
- **Independent browser calls overlap** while recording starts and stops.
- **Coverage is per function, not per block.** Every test still records the same files.

## What Next.js needed from niddy

- **Where the chunks are.** Next serves `.next/static/...` at `/_next/static/...`, so the config sets `niddyDistDir: '.next'` and `niddyPublicPath: '/_next/'`.
- **Map names.** Turbopack names each chunk's source map apart from the chunk, so niddy follows the chunk's `sourceMappingURL` comment.
- **Source paths.** Turbopack writes sources as `turbopack:///[project]/apps/shop/src/...`, where `[project]` is the monorepo root, not the app. niddy finds the directory where that path exists, starting from the app and walking up.

## What the records show

- **Small modules get inlined.** Turbopack folds a tiny module into the one that imports it, so `src/lib/returns.ts` only shows up once its function runs, not when the returns page loads.

- **Every module that ran counts as executed.** Turbopack wraps each module in a function, so the "loaded only" distinction from Vite builds doesn't appear here.
- **Client components that aren't rendered never run,** even on a route that imports them: the rod page never loads the size guide button.
- **The page URL shows as unmapped.** It's Next's inline `<script>` tags in the HTML, which have no source map.
- **niddy's defaults, its naive baseline, and RenderDocument left on all recorded every test of the first 17.** App Router navigations are client-side, so the document rarely changes. The coverage lab covers the cases where it does.
