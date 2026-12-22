# niddy

Run the Playwright tests your change touched, and prove you skipped the rest safely.

niddy records which source files each Playwright test actually runs in the browser. From that map it picks the tests a pull request can affect, runs everything when it can't be sure, and audits the tests it skipped so every miss stays on the record.

**Status: prototype.** Per-test coverage recording works and is checked against ground truth. `niddy select --run` runs only the tests a branch's changes touched, and what they depend on, and a catalogue of 44 bugs injected into the storefront shows it picks every test that catches one. After a full run, `niddy audit` adds a line to an append-only ledger: the selection niddy would have made, the run's result and every failure in a test it would have skipped. Each of those raw misses is labelled likely flaky, likely regression or unclear from the test's earlier runs on main, in a file of its own, and the raw count is always shown beside the labels. Each audit also prints an exact 95% upper bound on the miss rate (the share of audits that would have skipped tests and had a miss) and how often niddy would have run the whole suite instead. niddy starts in shadow mode: `select --run` shows the selection but runs the whole suite, so every run can be audited. With `mode: 'selective'` in `niddy.config.ts` it runs the selection, except on the 10% of pull requests (`auditShare`) picked for audit by a hash of their number, which run everything. `select` and `audit` print the test time the selection skips (the skipped tests' durations), and, once the ledger has 10 timed full runs, about how much wall-clock time that is. `select --report <file>` writes all of it as a Markdown pull request report: the selected tests and why, the skipped ones, time saved, the audit's raw misses and upper bound, the fallback rate, and known-flaky tests in the selection. Name the file `.html` for the same report as one self-contained page that works offline, and give `--report` twice for both. A GitHub Action (`action.yml`) records the map on main, selects and reports on pull requests, and keeps the ledger on a `niddy-data` branch. niddy's own repository runs its site's suite through it in shadow mode (`.github/workflows/niddy.yml`). niddy isn't on npm yet.

## Try it

You need Node 22.18 or later. niddy's TypeScript runs directly in Node, with no build step.

```sh
git clone https://github.com/knlrvr/niddy.git
cd niddy
npm install
npx playwright install chromium   # or: export CHROME_PATH=/path/to/chrome
npm run demo
```

`npm run demo` builds niddy's own website, runs its Playwright suite with niddy recording, then prints the map:

```
niddy map: run "snapshot", 13 tests, 6 source files

tests/docs.spec.ts › each quickstart code block copies its own text
    src/docs.ts  (loaded only)
    src/shared/chrome.ts
    src/site-config.ts  (loaded only)
...
Tests per source file:
      3  src/docs.ts
      8  src/main.ts
     10  src/shared/chrome.ts
...
```

"Loaded only" means the file's module code ran but none of its functions did.

## What's in the repo

| Path | What it is |
| --- | --- |
| `packages/niddy` | The package: a Playwright fixture (`niddy/playwright`) and the `niddy` CLI. |
| `apps/site` | niddy's website, and niddy's first real test suite, which CI also runs selectively with `niddy select --run --mode selective` (`npm run check:run -w apps/site`), and the `niddy` workflow runs through the action in shadow mode on every pull request and push to main (`niddy.config.ts`). Its landing-page swatch shows the storefront's real map and selections. |
| `apps/shop` | A Next.js storefront for a made-up tackle shop (App Router, Turbopack builds), 22 routes, 85 tests with a setup project, serial groups (one sharing a page made in `beforeAll`) and `beforeAll`, and hand-checked answers for 19 of them. `npm run faults -w apps/shop` injects 44 faults and checks selection picks every test that catches one; the latest results are in [`apps/shop/faults/RESULTS.md`](apps/shop/faults/RESULTS.md). |
| `apps/coverage-lab` | Twenty-four tests with hand-checked answers: navigation scenarios (service workers and cross-site iframes included), pages shared across tests, and a retried test. Proves the recorder is complete, or says when it isn't. |

Users will install only `packages/niddy`. The apps are how it's built and proven.

## Using it in your own suite

See the [quickstart](apps/site/docs.html). In short: import `test` from `niddy/playwright`, launch Chromium with `niddyChromiumArgs`, add `niddyGlobalSetup` to `globalSetup`, build with source maps, run your tests, then `npx niddy doctor` to check the setup, see how many tests were recorded and confirm no record holds your source code, and `npx niddy map`. `npx niddy record` saves the run as one map for the current commit, at `.niddy/maps/<commit>.json.gz`, with the lockfile's hash and a fingerprint of the build it ran against; `npx niddy map --map <file>` reads it back. `npx niddy select --base main` finds the map at the branch's merge base with `main` and lists the tests the branch's changes touched, each with its reasons (`--json` for the same as data); `--run` runs them with Playwright and exits with its code, passing anything after `--` on to Playwright. After the run, niddy compares the browser it ran on and how the build wrote its source maps with the map's; if either differs, it says so and runs the whole suite. Tests tagged `@smoke` always run, and docs (READMEs, licences, changelogs, `docs/`) add nothing. A file the map doesn't know, such as a new file, a type-only file or a CSS module, selects the tests of the files that import it, found by a static import scan; a test helper runs every test file that imports it, directly or through other helpers. The selection then grows to what its tests depend on, read from `playwright test --list` and the test files: the rest of a serial group, the whole file when it has `beforeAll` or `afterAll`, `mode: 'serial'` or a worker-scoped fixture, and the projects a selected test's project depends on, with their teardowns (`--playwright-config <file>` if the config isn't the default). niddy records Chromium only, so a test selected in Chromium is also selected in every Firefox and WebKit project, and a changed file that branches on the browser (the user agent, an engine's globals, vendor prefixes, `@supports` or `CSS.supports`), now or at the map's commit, runs every test in those projects. Safety rules run the whole suite, naming the rule, when dependencies, the lockfile, build, env or test config, global CSS, public assets or server code change. That includes a file the map knows from the browser that server code also imports, other than through a `'use client'` module, such as a price formatter a server component calls: the map only knows its browser side. The whole suite also runs when the map no longer matches the pull request: a different build fingerprint (naming the input that changed, including the files and environment variables passed to `record` with `--build-input` and `--build-env`), lockfile, niddy version or installed Playwright. To ask for the whole suite by hand, put `[run-all]` in a commit message on the branch or in the pull request's title, or add the `niddy: run-all` label. niddy reads the title from `NIDDY_PR_TITLE` and the labels from `NIDDY_PR_LABELS` (a JSON array or a comma list), or from the pull request event in GitHub Actions. Set the tags, docs and extra run-everything globs in a `niddy.config.ts` next to the Playwright config, typed with `defineConfig` from `niddy/config`.

### In GitHub Actions

`action.yml` at the top of this repository is a GitHub Action with one `command` input. One workflow uses it in two jobs:

```yaml
name: Tests
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: write       # niddy keeps main's maps and the audit ledger on the niddy-data branch
  pull-requests: write  # only for comment: true

jobs:
  main:
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: lts/* }
      - run: npm ci && npx playwright install --with-deps chromium
      - run: npm run build
      - run: npx playwright test  # the full suite, recorded by niddy's fixture
      - uses: knlrvr/niddy@main
        if: success() || failure()
        with: { command: record }  # save the run as this commit's map
      - uses: knlrvr/niddy@main
        if: success() || failure()
        with: { command: audit }   # add the run to the audit ledger

  pull-request:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: lts/* }
      - run: npm ci && npx playwright install --with-deps chromium
      - run: npm run build
      - uses: knlrvr/niddy@main
        with: { command: select, comment: true }
```

- `record` saves the run as the commit's map on the `niddy-data` branch and keeps the newest 200 (`keep-maps`).
- `select` fetches the maps and the ledger, then runs the tests: the selection, or the whole suite in shadow mode or on a pull request sampled for audit. It writes the report to the job summary, uploads the HTML report as the `niddy-report` artifact, and with `comment: true` keeps one comment on the pull request up to date. When the run was a full one, it adds it to the ledger itself, so pull request audits need no job of their own.
- `audit` adds main's full run to the ledger.
- `niddy-data` holds no code, one folder per project (`working-directory`): `maps/` and `audit/`. niddy creates it on the first save and only ever adds commits to it. If another job pushed first, niddy fetches again and redoes its change on top, so no ledger line is lost.
- Other inputs: `base`, `data-branch`, `run` and `playwright-args`. See `action.yml`.

## Known limits

- Chromium only. Coverage comes from the Chrome DevTools Protocol.
- niddy turns off Chrome's RenderDocument feature during tests, because it discards a page's coverage on navigation.
- Verified in the coverage lab with one worker and with two parallel workers, and on a Next.js storefront built with Turbopack. Retries are recorded: every attempt gets its own record.
- Records browser code only. Next.js server components never reach the browser, so they're never in a record.
- Recording adds about 9% to the storefront suite's wall time (83 tests in about 6 s).
- Pages made outside the test's own context, such as one shared by a serial group from `beforeAll`, are recorded. Whatever runs in them between tests goes to the next test, so `beforeAll` work is in the first test's record; selection runs a serial group or a file with `beforeAll` as a whole anyway.
- Coverage is read per function. If a minifier inlines a small module into a function that ran, the module counts as run even if its branch wasn't taken.
- The GitHub Action is tested against a local git remote and runs on niddy's own repository, which is a single project with no forks sending pull requests so far. Until niddy is on npm, it runs its own copy of the CLI, but recording needs `niddy/playwright` in your project.
- `select --run` hands the selection to Playwright with `--test-list`, so it needs a Playwright version that has that option, as 1.66 does. A test whose title holds a `›` or a line break, or starts or ends with a space, can't be named on a test-list line, so its whole file runs in its project. Records from the run are compared with the map only when the run wrote them, so the check needs the niddy fixture and `niddyGlobalSetup`. A file the map doesn't know selects through its importers only when every chain of importers reaches a file the map knows or a test file; if one ends at a server component or at code no test ran, or the file is deleted, the whole suite runs. If Playwright can't list the suite, the whole suite runs too, since niddy can't tell how its tests depend on each other. Browser branches are found by a plain scan for those patterns, so a check written some other way, such as a feature test on an API only one engine has, isn't seen. Hooks, `mode: 'serial'` and worker-scoped fixtures are found by reading the test file and the helpers it imports, so one set up some other way, such as a fixture from a package, isn't seen. The scan follows relative imports and tsconfig `paths`, not imports between packages of a monorepo. Markdown inside the project counts as code unless it's a README-style file or under `docs/`, because an app can read Markdown on the server, where niddy can't see it; add globs to `docs` in `niddy.config.ts` to change that.
- Server code is found by where it lives (route handlers, middleware, `api/`, `server/`, `*.server.*`, Next.js app router files the map doesn't know) and by `'use server'`, `server-only` and `getServerSideProps`. A module both the browser and the server run, such as a shared helper, is looked up by its browser coverage only.
- The audit ledger is a local file, `.niddy/audit/ledger.jsonl` by default; the GitHub Action keeps it on the `niddy-data` branch. A pull request from a fork can't push there or comment with its token, so its audit and report are only in the job summary. A branch protection rule that covers every branch has to leave `niddy-data` out. Each line names the hash of the one before, so two audits appending to the same file at once leave a chain niddy refuses to add to. An audit with no pull request number counts as a run on main, which is the history misses are labelled from, so audit only full runs on main without one.
- The wall-clock estimate is test time avoided times the median ratio of wall-clock to test time in the ledger's full runs. It assumes the selected tests spread over the workers as well as the whole suite does; a small selection often spreads worse, so read it as an upper end.
- Records source files only. Request bodies, cookies and storage are never recorded, and source code is never copied: niddy refuses to write a record or map with a source map's `sourcesContent` in it, and `niddy doctor` fails if any record or saved map holds a line of your source.
- A map's build fingerprint covers the bundler's version, its config files, the tsconfig they extend and the `build` script. A build option set some other way, such as an environment variable or an extra file, counts only if you pass it to `niddy record` with `--build-env` or `--build-input`.

## License

MIT
