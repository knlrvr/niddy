# Tackle shop storefront

A Next.js storefront for a made-up tackle shop: App Router, production builds with Turbopack (Next's default), and `productionBrowserSourceMaps: true`. It's where niddy meets a real framework, and later the target for fault injection.

22 page routes and 6 API routes: home, categories, products, brands, deals, search, guides, stores, compare, wishlist, cart, checkout, gift cards, contact, FAQ, trip planner, returns, and a signed-in account area (login, overview, past orders). The header and footer are server components; each route has client components of its own, 42 browser files in all. State lives in `localStorage` (cart, wishlist, compare, followed brands), in a cookie (the session), and in server memory (return requests). Code loads late in two ways: `import()` on click (the reel size guide) and `next/dynamic` (the trip planner's tide chart).

## The suite

83 tests in 19 files, each covering a different part of the app, plus the patterns later tasks need:

- **Test helpers** (`tests/helpers.ts`): products, storage seeding, the saved session, and an add-to-cart shortcut.
- **A setup project** (`tests/auth.setup.ts`) signs in once and saves the session; `account.spec.ts` starts every test from it.
- **A `test.describe.serial` group** (`returns.spec.ts`): the second test looks up the return the first one created, through the server.
- **A file with `beforeAll`** (`catalog.spec.ts`) reads the catalog API once, and its tests check pages against it.
- **Fixed clocks** (`page.clock`) for the deals countdown and the 30-day return window.

17 tests have hand-written expected answers in `tests/expected.json`; the rest are checked for a complete recording. `npx niddy map` after a run shows every browser file run by at least one test.

## Run it

```sh
npm install                       # from the repo root
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/shop             # build, run the suite, check every recording
```

`scripts/check.mjs` fails unless every attempt in Playwright's report has a complete recording with at least one source file, and every test in `tests/expected.json` ran exactly the files listed there. The expected answers cover browser code only: server components and `src/lib/catalog.ts` never reach the browser.

## Overhead

```sh
npm run overhead -w apps/shop     # build, one warm-up, then 5 runs off and 5 on, alternating
```

It writes `.niddy/overhead.md` with the median and range of the suite's wall time and the summed test time. Pass a number to change the run count. On an M-series Mac (10 CPUs, Chrome 161, Node 26), 83 attempts per run:

| Measure | Off | On | Overhead |
| --- | --- | --- | --- |
| Suite wall time | 5.81 s (5.69 to 5.82) | 8.49 s (8.44 to 8.55) | +46% |
| Total test time | 20.23 s (19.47 to 20.36) | 33.22 s (32.70 to 33.95) | +64% |

Timing the recorder's phases in one run put about 11 of the 13 extra seconds in mapping coverage to source files at the end of each test. Each test reads and parses the Next source maps again, so the cost isn't the recording itself.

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

## Not covered yet

- **A page shared across tests.** Serial groups often open one page in `beforeAll` with `browser.newPage()` and pass it from test to test. niddy records the pages in each test's own context, so those tests would record nothing. This suite's serial group shares state through the server instead.
