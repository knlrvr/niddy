# Tackle shop storefront

A Next.js storefront for a made-up tackle shop: App Router, production builds with Turbopack (Next's default), and `productionBrowserSourceMaps: true`. It's where niddy meets a real framework, and later the target for fault injection.

Six routes (home, category, product, cart, checkout, account), a shared server-rendered header with a client cart badge, a client component on each route, a cart kept in `localStorage`, and one `import()` on click (the reel size guide).

## Run it

```sh
npm install                       # from the repo root
npx playwright install chromium   # or set CHROME_PATH to an installed Chrome
npm test -w apps/shop             # build, run the suite, check every recording
```

`scripts/check.mjs` fails unless every attempt in Playwright's report has a complete recording with at least one source file, and every test in `tests/expected.json` ran exactly the files listed there. The expected answers cover browser code only: server components and `src/lib/catalog.ts` never reach the browser.

## What Next.js needed from niddy

- **Where the chunks are.** Next serves `.next/static/...` at `/_next/static/...`, so the config sets `niddyDistDir: '.next'` and `niddyPublicPath: '/_next/'`.
- **Map names.** Turbopack names each chunk's source map apart from the chunk, so niddy follows the chunk's `sourceMappingURL` comment.
- **Source paths.** Turbopack writes sources as `turbopack:///[project]/apps/shop/src/...`, where `[project]` is the monorepo root, not the app. niddy finds the directory where that path exists, starting from the app and walking up.

## What the records show

- **Every module that ran counts as executed.** Turbopack wraps each module in a function, so the "loaded only" distinction from Vite builds doesn't appear here.
- **Client components that aren't rendered never run,** even on a route that imports them: the rod page never loads the size guide button.
- **The page URL shows as unmapped.** It's Next's inline `<script>` tags in the HTML, which have no source map.
- **niddy's defaults, its naive baseline, and RenderDocument left on all record every test.** App Router navigations are client-side, so the document rarely changes. The coverage lab covers the cases where it does.
