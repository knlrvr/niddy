# niddy

Run the Playwright tests your change touched, and prove you skipped the rest safely.

niddy records which source files each Playwright test actually runs in the browser. From that map it picks the tests a pull request can affect, runs everything when it can't be sure, and audits the tests it skipped so every miss stays on the record.

**Status: prototype.** Per-test coverage recording works and is checked against ground truth. `niddy select --run` runs only the tests a branch's changes touched, and what they depend on, and a catalogue of 44 bugs injected into the storefront shows it picks every test that catches one. After a full run, `niddy audit` adds a line to an append-only ledger: the selection niddy would have made, the run's result and every failure in a test it would have skipped. Each of those raw misses is labelled likely flaky, likely regression or unclear from the test's earlier runs on main, and from `niddy flake repro` if it has seen the test both pass and fail, in a file of its own, and the raw count is always shown beside the labels. Each audit also prints an exact 95% upper bound on the miss rate (the share of audits that would have skipped tests and had a miss) and how often niddy would have run the whole suite instead. niddy starts in shadow mode: `select --run` shows the selection but runs the whole suite, so every run can be audited. With `mode: 'selective'` in `niddy.config.ts` it runs the selection, except on the 10% of pull requests (`auditShare`) picked for audit by a hash of their number, which run everything. `select` and `audit` print the test time the selection skips (the skipped tests' durations), and, once the ledger has 10 timed full runs, about how much wall-clock time that is. `select --report <file>` writes all of it as a Markdown pull request report: the selected tests and why, the skipped ones, time saved, the audit's raw misses and upper bound, the fallback rate, and known-flaky tests in the selection, from main's history or `flake repro`, with Explain's most likely explanation when it has one. Name the file `.html` for the same report as one self-contained page that works offline, and give `--report` twice for both. A GitHub Action (`action.yml`) records the map on main, selects and reports on pull requests, and keeps the ledger on a `niddy-data` branch. niddy's own repository runs its site's suite through it in shadow mode (`.github/workflows/niddy.yml`). `npm run budget` checks a [performance budget](#performance-budget): recording adds about 9% to the storefront's suite, and selection takes about 0.4 s. [Privacy and security](#privacy-and-security) lists what every file niddy writes holds, who can read it and how long it's kept, with a threat model. Work on Explain, the flake analysis, has started: an opt-in event recording (`niddyEvents`), redacted before it's written, `niddy flake repro <test>`, which reruns a flaky test, optionally under stress, until it has enough passing and failing runs to compare, and `niddy flake explain <test>`, which compares the environments the runs ran in, then ranks what tells its failing runs from its passing ones and labels how strong the evidence for each is, with an HTML page setting a failing run beside a passing one, and `niddy flake clusters`, which groups flaky tests by their most likely explanation. It's on npm: `npm install -D niddy`.

## Try it

You need Node 22.18 or later. `npm install` also builds the niddy package from its TypeScript into `packages/niddy/dist/`, which the apps load as a user's project would.

```sh
git clone https://github.com/knlrvr/niddy.git
cd niddy
npm install
npx playwright install chromium   # or: export CHROME_PATH=/path/to/chrome
npm run demo
```

`npm run demo` builds niddy's own website, runs its Playwright suite with niddy recording, then prints the map:

```
niddy map: run "snapshot", 16 tests, 10 source files

tests/docs.spec.ts › each quickstart code block copies its own text
    src/docs.ts  (loaded only)
    src/shared/chrome.ts
    src/shared/knit-wordmark.ts
    src/shared/page.ts
...
Tests per source file:
      5  src/docs.ts
     11  src/main.ts
     16  src/shared/chrome.ts
...
```

"Loaded only" means the file's module code ran but none of its functions did.

## What's in the repo

| Path | What it is |
| --- | --- |
| `packages/niddy` | The package: a Playwright fixture (`niddy/playwright`) and the `niddy` CLI. Written in TypeScript that Node runs directly; `npm run build` compiles it to `dist/` with type declarations, which is what's published and what the apps load. The root `demo`, `test`, `lab`, `shop` and `budget` scripts build it first; after changing its source, build it before running an app's own scripts. |
| `apps/site` | niddy's website, and niddy's first real test suite, which CI also runs selectively with `niddy select --run --mode selective` (`npm run check:run -w apps/site`), and the `niddy` workflow runs through the action in shadow mode on every pull request and push to main (`niddy.config.ts`). Its landing-page swatch shows the storefront's real map and selections. |
| `apps/shop` | A Next.js storefront for a made-up tackle shop (App Router, Turbopack builds), 22 routes, 85 tests with a setup project, serial groups (one sharing a page made in `beforeAll`) and `beforeAll`, and hand-checked answers for 19 of them. `npm run faults -w apps/shop` injects 44 faults and checks selection picks every test that catches one; the latest results are in [`apps/shop/faults/RESULTS.md`](apps/shop/faults/RESULTS.md). `npm run flakes -w apps/shop` builds it with six planted flakes (`apps/shop/flakes/`), for Explain. |
| `apps/coverage-lab` | Twenty-four tests with hand-checked answers: navigation scenarios (service workers and cross-site iframes included), pages shared across tests, and a retried test. Proves the recorder is complete, or says when it isn't. |
| `scripts/budget.mjs` | The [performance budget](#performance-budget) (`npm run budget`): niddy's overhead, speed and storage on all three apps, against targets. |

Users will install only `packages/niddy`. The apps are how it's built and proven.

## Using it in your own suite

Install it with `npm install -D niddy` (Node 22.18 or later, `@playwright/test` 1.49 or later), then see the [quickstart](apps/site/docs.html). In short: import `test` from `niddy/playwright`, launch Chromium with `niddyChromiumArgs`, add `niddyGlobalSetup` to `globalSetup`, build with source maps, run your tests, then `npx niddy doctor` to check the setup, see how many tests were recorded and confirm no record holds your source code, and `npx niddy map`. `npx niddy record` saves the run as one map for the current commit, at `.niddy/maps/<commit>.json.gz`, with the lockfile's hash and a fingerprint of the build it ran against; `npx niddy map --map <file>` reads it back. `npx niddy select --base main` finds the map at the branch's merge base with `main` and lists the tests the branch's changes touched, each with its reasons (`--json` for the same as data); `--run` runs them with Playwright and exits with its code, passing anything after `--` on to Playwright. After the run, niddy compares the browser it ran on and how the build wrote its source maps with the map's; if either differs, it says so and runs the whole suite. Tests tagged `@smoke` always run, and docs (READMEs, licences, changelogs, `docs/`) add nothing. A file the map doesn't know, such as a new file, a type-only file or a CSS module, selects the tests of the files that import it, found by a static import scan; a test helper runs every test file that imports it, directly or through other helpers. The selection then grows to what its tests depend on, read from `playwright test --list` and the test files: the rest of a serial group, the whole file when it has `beforeAll` or `afterAll`, `mode: 'serial'` or a worker-scoped fixture, and the projects a selected test's project depends on, with their teardowns (`--playwright-config <file>` if the config isn't the default). niddy records Chromium only, so a test selected in Chromium is also selected in every Firefox and WebKit project, and a changed file that branches on the browser (the user agent, an engine's globals, vendor prefixes, `@supports` or `CSS.supports`), now or at the map's commit, runs every test in those projects. Safety rules run the whole suite, naming the rule, when dependencies, the lockfile, build, env or test config, global CSS, public assets or server code change. That includes a file the map knows from the browser that server code also imports, other than through a `'use client'` module, such as a price formatter a server component calls: the map only knows its browser side. The whole suite also runs when the map no longer matches the pull request: a different build fingerprint (naming the input that changed, including the files and environment variables passed to `record` with `--build-input` and `--build-env`), lockfile, niddy version or installed Playwright. To ask for the whole suite by hand, put `[run-all]` in a commit message on the branch or in the pull request's title, or add the `niddy: run-all` label. niddy reads the title from `NIDDY_PR_TITLE` and the labels from `NIDDY_PR_LABELS` (a JSON array or a comma list), or from the pull request event in GitHub Actions. Set the tags, docs and extra run-everything globs in a `niddy.config.ts` next to the Playwright config, typed with `defineConfig` from `niddy/config`.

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
- Other inputs: `base`, `data-branch`, `run`, `playwright-args` and `report-retention-days` (14 by default). See `action.yml`, and [Privacy and security](#privacy-and-security) for what each file holds, who can read it and how long it's kept.

## Performance budget

`npm run budget` measures what niddy costs on the storefront, the site and the coverage lab, and exits with an error if an app misses a target. For each app it compares 5 suite runs with recording off and 5 with it on, alternating, after one warm-up. Then it records a map and audits the run in a throwaway clone where one source file has changed, gives the clone a ledger of 1,000 audits (about a year of a busy repository), and times `niddy select --timings` writing both reports. `select --timings` prints how long each step took. On an M-series Mac (10 CPUs, Chrome 161, Node 22), medians:

| Measure | Storefront | Site | Coverage lab | Target |
|---|---|---|---|---|
| Attempts per run | 85 | 13 | 25 | |
| Recording overhead, suite wall time | +9.3% (6.00 → 6.55 s) | +1.3% (2.39 → 2.42 s) | +140% (3.77 → 9.04 s), not held to the target | under 10% |
| Added to a test, median | 22 ms | 24 ms | 10 ms | |
| Selection time (`niddy select`, start to finish) | 411 ms | 360 ms | 364 ms | under 5 s |
| of which Playwright's test list | 268 ms | 236 ms | 238 ms | |
| Map lookup | 20 ms | 19 ms | 19 ms | under 250 ms |
| Reading a 1,000-audit ledger | 13 ms | 4 ms | 6 ms | |
| Report time (the audit's numbers, Markdown and HTML) | 5 ms | 3 ms | 3 ms | under 100 ms |
| Map size per commit, gzipped | 6.2 KB | 1.4 KB | 2.1 KB | under 256 KB |
| Maps on `niddy-data` at `keep-maps` 200 | 1.2 MB | 0.3 MB | 0.4 MB | |
| One ledger line | 5.7 KB | 1.4 KB | 2.1 KB | |
| `niddy record` | 85 ms | 80 ms | 81 ms | |

- The coverage lab is the recorder's worst cases on purpose, so its overhead is shown but not held to the target. One test waits out the 5 s timeout for a service worker the browser stopped, which is 5.0 s of the 5.3 s; the others add 10 to 45 ms each, which is a lot on tests that take about 100 ms.
- The storefront's 9.3% is close to the line: five runs can land a point or two either way, and fifteen gave 8.8% (see `apps/shop/README.md`).
- Selection time is almost all Playwright listing the suite, which niddy needs to know what each test depends on. The rest is under 150 ms.
- The overhead and selection targets are the design's starting points. The others were set from these numbers, with room for suites several times larger: a map grows with tests times files, and the ledger by one line per audit.

## Privacy and security

niddy stores which files each test ran, not what's in them. It never copies source code: it refuses to write a record or map with a source map's `sourcesContent` in it, and `niddy doctor` fails if any record or saved map holds a line of your source. By default it doesn't record requests, headers, cookies, storage, console messages, screenshots or the page's text. Event recording, which a project turns on with `niddyEvents` for flake analysis, records some of these, redacted first: see [Event recording](#event-recording-opt-in). CI artifacts get downloaded, shared and kept, so this section is written as if the wrong person will read them.

### What every file holds

| File | Where | What's in it |
|---|---|---|
| Records | `.niddy/runs/<run>/*.json`, one per test attempt | The test's ID, file, title path, project and tags. The attempt's retry number, status, duration, start time, worker, shard, and the IDs of the tests that ran before it in its worker. The repo paths of the source files it ran, and the URLs of scripts niddy couldn't map, cut to scheme, host and path: no query string, fragment, user name or password. niddy's own recording errors, with URLs cut the same way. How many pages and coverage reads it took, how the source maps named files, and the Playwright and browser versions. The environment it ran in: OS and kernel release, CPU architecture, model and count, memory in GB, Node version, the test process's time zone and locale, the CI provider, GitHub Actions' runner OS, image and whether it's GitHub-hosted, the build (`NIDDY_BUILD`, or the commit CI says it built) and the worker count; never the host name, user name or other environment variables. Where its event recording is, if any, and the stress `flake repro` ran it under |
| Maps | `.niddy/maps/<commit>.json.gz` | The commit, whether the working tree had changes, the repository as host/owner/name (never a remote URL, which can hold credentials), the run name, and the Playwright, browser and niddy versions. The lockfile's path and SHA-256. The build fingerprint: each input's name (a file path, or `env:` and a variable's name) with the SHA-256 of its contents or value. How the source maps named files. Each test's ID, file, title path, project, tags, status, duration, attempt count and the source files it ran, then each file with the tests that ran it |
| Map index | `maps/index.json`, on the data branch only | The commits that have a map there, oldest first |
| Ledger | `.niddy/audit/ledger.jsonl` | One line per audit: when it ran, the commit, the base branch, the merge base, the map's commit, the pull request's number and the run name. The selection niddy would have made: test IDs, files, and the reasons for a whole-suite run, which quote the pull request's title when the title asked for one. The suite's result counts and times, each test's outcome, each raw miss (test ID, file, title path, project, attempt statuses), and the hash of the line before |
| Labels | `.niddy/audit/classifications.jsonl` | One line per raw miss: the label, its reason, the counts of main runs it rests on, the ledger line's hash and the test's ID |
| Event recordings | `.niddy/runs/<run>/events/*.json`, one per test attempt, only with `niddyEvents` on | The test's ID, the redaction policy, and the attempt's events, each timed from the test's start: pages opened, navigations, load events, requests and responses (method, URL as scheme, host, path and query parameter names, resource type, status, duration, allowlisted headers, a hash and the size of fetch and XHR bodies, and the text of bodies the settings name), console messages, page errors with five stack lines, `test.step` starts and ends with their titles, and actions (the event type, a named key such as Enter, and what was acted on: tag, role, test ID, id, name, input type, and the label of a button, link or similar). Cookie names with their domain and path, and storage key names with their origin, each with whether it was there at the start and the end and whether its value changed. The browser's time zone, locale and UTC offset. Text goes through the project's hooks and then niddy's rules |
| Flake manifests | `.niddy/flakes/<test ID>.json`, from `flake repro` | The test's ID, file, title path and project, and each batch: its run name, stress (CPU slowdown, added latency, workers), whether it ran the whole file, start time, and passed and failed counts. Beside it, the one-line test list repro hands Playwright |
| Explain reports | the file `flake explain --html` names | The test's title path and project, the runs' counts, environment values and record file names, the hypotheses, and two runs' events as Explain keys them (URL templates without query values, action targets as recorded, console and error text as redacted), each with its time |
| Test list | `.niddy/test-list.txt`, from `select --run` | The selected tests' projects, files and titles, for Playwright's `--test-list` |
| Reports | the files `select --report` names; `.niddy/report.md` and `.niddy/report.html` in the action | The selection: test files, titles and projects, and why each ran or was skipped. Time saved, the audit's counts and upper bound, the fallback rate and known-flaky tests, each with its failures on main or under `flake repro` and, if Explain has one with enough evidence, its most likely explanation |

niddy's output in a terminal or a CI log holds the same kinds of things: paths, titles, projects, reasons, counts and times. It never prints environment variables, tokens or file contents. Playwright's own reports, traces, screenshots and videos aren't niddy's: your Playwright config decides what they hold.

### Who can read it

- **`.niddy/` on your machine or a CI runner**: whoever can read that folder. Add it to `.gitignore`. A runner's copy goes when the job ends.
- **The `niddy-data` branch**: anyone who can read the repository, which for a public repository is everyone. Its history holds every map and ledger line saved since the branch was made, including the maps `keep-maps` pruned from its tree.
- **The job summary and log**: anyone who can see the repository's Actions runs.
- **The `niddy-report` artifact**: anyone who can see the run and download its artifacts.
- **The pull request comment**: anyone who can read the pull request.

### How long it's kept

| What | Kept |
|---|---|
| Records | Until the next run with the same name starts: niddy's global setup deletes them first. A CI runner's go when the job ends |
| Event recordings | With their record, and at most 14 days (`retainDays`) in any run folder: the global setup deletes older ones, whether or not recording is still on |
| Test list | Until the next `select --run` writes over it |
| Flake manifests, and the records of `flake repro`'s batches (`runs/flake-*`) | Until you delete them. Each batch's event recordings go after `retainDays` like any other |
| Maps in `.niddy/maps/` | Until you delete them |
| Maps on `niddy-data` | The newest 200 in the branch's tree (`keep-maps`). Older ones stay in its history |
| Ledger and labels | For good. niddy never prunes them, because the miss rate and its upper bound come from all of it |
| The `niddy-report` artifact | 14 days (`report-retention-days`) |
| Job summary and log | The repository's log retention setting |
| The pull request comment | Until someone deletes it. niddy edits its one comment rather than adding more |

To remove everything the action saved, delete the `niddy-data` branch. The ledger then starts again from nothing, so the miss rate is unknown until new audits build up. A clone or fork that fetched the branch keeps its copy.

### Event recording (opt-in)

Off unless a project sets `niddyEvents` in `use`. Nothing reads these files yet: they're the input for the flake analysis that comes next, recorded now so the privacy rules exist before anything depends on them.

```ts
use: {
  niddyEvents: {
    headers: ['content-type', 'x-request-id'], // the default: content-type, content-length, cache-control
    bodies: ['/api/flags'],                     // URL path globs whose response text is kept, up to 4 KB
    retainDays: 7,                              // default 14
    redact: { text: (s) => s.replace(/ACCT-\d+/g, '<account>') },
  },
}
```

- **Never stored:** cookie and storage values (they're hashed in memory to tell whether they changed, and only that answer is written), input values and typed characters (only named keys such as Enter and Tab), the `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` headers (niddy refuses to list them), and query parameter values.
- **Redaction order:** the project's hooks (`url`, `header`, `text`, `body`) see each raw value first. niddy's rules then run on whatever they return, so no hook can undo them: URLs lose query values, fragments and credentials, and emails, bearer tokens, JWTs, long mixed letter-and-digit secrets and card-number-shaped digits are replaced. A hook that throws fails closed: the value becomes `<redaction failed>`.
- **The policy:** each events file, and its record, carries a policy ID covering the settings, the hooks' code and the version of niddy's rules. Runs are only comparable under the same policy.
- **Scope:** the test's own context only, and in it only the top frame's actions and storage. `test.step` is seen only on niddy's own `test`; a test made with `mergeTests()` has a `step` of its own, which niddy doesn't see. Accessibility snapshots aren't recorded yet.

### Reproducing and explaining a flaky test

```sh
npx niddy flake repro "checkout pays by card"          # its ID, its title, or part of its title
npx niddy flake repro "checkout pays by card" --cpu 4 --latency 200 --workers 4
```

`flake repro` reruns one test in batches of 10 (`--batch`), each a Playwright run of its own with `--repeat-each` and no retries, until it has 10 passing and 10 failing runs (`--min`) or 100 attempts (`--max`). Event recording is on for those runs even when the config leaves it off, with the config's own settings if it has any. `--cpu` slows the CPU that many times and `--latency` adds milliseconds to every request, both through the DevTools Protocol; `--workers` is Playwright's. `--whole-file` runs the test's whole file, for a flake that depends on the tests before it, and still counts only the test. Every record says the stress it ran under, and the manifest lists each batch with its stress and scope, so batches under the same setting from earlier invocations count toward the target, and passing and failing runs are only ever compared under the same setting.

Then `npx niddy flake explain "checkout pays by card"` compares them. It takes one setting (`--setting`, such as `cpu4-latency200`; by default the one with the most runs on its smaller side), lines the runs up by window (a window opens at each action and each `test.step`), and turns each run into facts: what happened, what responses and clicks carried, which of two events came first, which responses were slower than in every passing run, and how the run started. Facts true of nearly the same runs are grouped, and the groups are ranked by how much more common they are in failing runs, weighted by kind (order and timing first) and, gently, by how early they happen. Each line says in how many failing and passing runs it holds.

One test yields hundreds of candidate facts, so some look telling by chance. Each group gets a one-sided Fisher's exact test, and the test's groups a Benjamini–Hochberg correction, which keeps the expected share of false findings among those under q = 0.05 at 5%. Statistics can't fix runs that aren't independent (a batch shares a machine and a server), so each line also says how many separate executions (repro batches, or CI runs) it holds in, and gets a label:

| Label | When |
|---|---|
| strong | q under 0.05, in at least 50 points more of failing runs than of passing runs, holding in at least 2 separate executions, at least one of them a `flake repro` batch |
| suggestive | q under 0.05 and at least 50 points more, but not yet holding in 2 executions or reproduced; the line says what's missing |
| not enough evidence | anything else, and everything while either side has fewer than 10 runs. A split the correction doesn't keep is never more than this, so a test that fails at random gets no explanation |

Environments are compared first. Every environment value that varies across the runs (the browser's time zone and locale, the OS, Node, CPU, memory, CI runner, build, worker slot and shard) is tested the same way, as the values failures cluster on, such as "browser time zone is America/Los_Angeles or America/New_York". A value needs at least 3 runs to count, and a key with a value for nearly every run isn't compared. An environment fact that holds up goes above every fact about the app, whose own facts may only follow from it, and `flake explain` says first which values varied and whether failures cluster on one.

A label is about the evidence, not a verdict: "strong" means the fact reliably tells failing runs from passing ones, not that it's the cause. So `flake explain` leads with "Most likely explanation (strong): click button "Reserve" before response GET /api/member" and the evidence ("Evidence: 15 of 15 failing runs, 0 of 15 passing runs"), and with too little evidence it says so and names only a candidate. `--html <file>` also writes the explanation as one self-contained page, with a failing run beside a passing one, lined up by window, and the events the explanation is about highlighted (requests for static files are counted, not listed).

`npx niddy flake clusters` explains every test with runs and groups those whose most likely explanation reads the same, once occurrence numbers, body hashes and "the 3rd click" are left out, such as `order: response GET /api/session before click button "Checkout"`. Clusters are ranked by the tests in them times their mean failure rate, so one cause behind several flaky tests comes first. Tests without an explanation that has enough evidence aren't clustered. With a coverage map (`--map`, or the newest in `.niddy/maps`), each cluster names the files every one of its tests touched and no stable test did: where to look first.

`npx niddy flake verify "checkout pays by card"` tests an explanation by intervening. It delays one response, by default the one the most likely explanation names (for "click before response GET /api/session", the session response; for a slow response, that response), or the one `--delay "GET /api/session"` names, by `--ms` (500). Batches of the test with the delay alternate with control batches (`--runs` 30 each, `--batch` 5), and the controls get the same route with no delay, since routing any request slows a context slightly. If the delay makes the test fail significantly (one-sided Fisher's exact test, p under 0.05) and at least 15 points more often, the explanation is "supported", otherwise "not supported": evidence, never proof. A delay can break a test another way, and a test whose control already fails most of the time leaves little room to fail more, which verify says. It can't intervene on an environment or on what a click landed on. Its runs go in run folders named `verify-…`, kept like any other, and not in the flake manifest.

Explain feeds the rest of niddy. A miss in a test `flake repro` has seen both pass and fail is labelled likely flaky, unless main shows it failing every time, and the pull request report marks such a test as known flaky with its repro counts and most likely explanation.

### Threat model

- **Secrets in logs and files.** Secrets turn up in URLs (signed URLs, API keys in a query string, credentials before the host), so niddy keeps URLs without those parts, and it doesn't record bodies, headers, cookies or storage at all. A script URL's path is kept, so a secret in a path, rather than in a query, would be stored. Test titles, file paths and project names are stored and printed as written, so keep secrets and customer data out of them: a data-driven test that puts an email address in its title puts it in the map, the ledger and the report. `record --build-env` stores the SHA-256 of each variable's value, not the value, but anyone who can guess a value can check the guess, so list build settings there, not secrets. In the action, the token reaches niddy as an environment variable, which GitHub masks in logs, and git pushes with the credentials `actions/checkout` set up, never a URL with a token in it.
- **Event recordings.** niddy's rules match patterns, so a secret with no recognizable shape (a short password echoed to the console, a name in a button's label) is kept unless a hook removes it: add hooks for your app's own identifiers. A body hash can't be reversed, but a short predictable body (`{"admin":true}`) can be guessed and checked; set `hashBodies: false` if that matters. The page can see niddy's `__niddyEvent` binding and send it made-up actions, which is the same trust as the rest of a run.
- **Untrusted test content.** The app under test and the tests run whatever the branch says, and they produce the records, so a run's audit is only as trustworthy as the code that ran. Classifications learn only from main's runs. The ledger's hash chain catches a line that was edited, or removed from anywhere but the end, and two audits appending at once. It doesn't stop someone who can push to `niddy-data` from rewriting the whole chain, so it guards against accidents, not people. Titles and paths are escaped in the HTML report, which has no scripts, links or images, and in the Markdown report, where a title can't add a link, an image or markup, mention a person or team, or reference an issue.
- **Pull requests from forks.** On the `pull_request` event, GitHub gives a fork's pull request a read-only token and no secrets. niddy can't push to `niddy-data` or comment, says so, and leaves the report in the job summary. Don't run niddy from `pull_request_target`, which runs with the base repository's write token and secrets: a fork's tests would run with them.
- **Who can read CI artifacts.** Everyone listed under "Who can read it". On a public repository that's the public: the data branch, job summaries, artifacts and comments hold nothing beyond test titles, paths and results, as long as those are fit to publish.

## Known limits

- Chromium only. Coverage comes from the Chrome DevTools Protocol.
- niddy turns off Chrome's RenderDocument feature during tests, because it discards a page's coverage on navigation.
- Verified in the coverage lab with one worker and with two parallel workers, and on a Next.js storefront built with Turbopack. Retries are recorded: every attempt gets its own record.
- Records browser code only. Next.js server components never reach the browser, so they're never in a record.
- Recording adds about 9% to the storefront suite's wall time (85 tests in about 6 s), and about 20 ms to a typical test, so a suite of very short tests pays more in proportion. See [Performance budget](#performance-budget).
- Pages made outside the test's own context, such as one shared by a serial group from `beforeAll`, are recorded. Whatever runs in them between tests goes to the next test, so `beforeAll` work is in the first test's record; selection runs a serial group or a file with `beforeAll` as a whole anyway.
- `flake repro` applies `--cpu` and `--latency` to a page the test opens later (a popup) once Playwright reports it, so that page's first request can go unthrottled.
- `flake verify` only delays responses. On the flaky storefront it supports the race and slow-response explanations, says "not supported" for the early click (its control already fails 26 times in 30), and can't act on the time zone or the misplaced click.
- Explain is validated on six flakes planted in one storefront, and a test that fails at random (`npm run explain:check -w apps/shop`), not yet on real flaky tests and the commits that fixed them. It can only compare what varied in the runs it has: `flake repro` on one machine varies the worker and whatever the tests set, such as the browser's time zone, so a flake tied to a CI runner shows up only in runs from more than one. Environment facts take the values failures cluster on after seeing them, which flatters their p-values somewhat; at least 3 runs per value limits that.
- Coverage is read per function. If a minifier inlines a small module into a function that ran, the module counts as run even if its branch wasn't taken.
- The GitHub Action is tested against a local git remote and runs on niddy's own repository, which is a single project with no forks sending pull requests so far. It runs the CLI of the niddy your project installed, or its own copy if there isn't one; recording needs `niddy/playwright` installed either way.
- `select --run` hands the selection to Playwright with `--test-list`, so it needs a Playwright version that has that option, as 1.66 does. A test whose title holds a `›` or a line break, or starts or ends with a space, can't be named on a test-list line, so its whole file runs in its project. Records from the run are compared with the map only when the run wrote them, so the check needs the niddy fixture and `niddyGlobalSetup`. A file the map doesn't know selects through its importers only when every chain of importers reaches a file the map knows or a test file; if one ends at a server component or at code no test ran, or the file is deleted, the whole suite runs. If Playwright can't list the suite, the whole suite runs too, since niddy can't tell how its tests depend on each other. Browser branches are found by a plain scan for those patterns, so a check written some other way, such as a feature test on an API only one engine has, isn't seen. Hooks, `mode: 'serial'` and worker-scoped fixtures are found by reading the test file and the helpers it imports, so one set up some other way, such as a fixture from a package, isn't seen. The scan follows relative imports and tsconfig `paths`, not imports between packages of a monorepo. Markdown inside the project counts as code unless it's a README-style file or under `docs/`, because an app can read Markdown on the server, where niddy can't see it; add globs to `docs` in `niddy.config.ts` to change that.
- Server code is found by where it lives (route handlers, middleware, `api/`, `server/`, `*.server.*`, Next.js app router files the map doesn't know) and by `'use server'`, `server-only` and `getServerSideProps`. A module both the browser and the server run, such as a shared helper, is looked up by its browser coverage only.
- The audit ledger is a local file, `.niddy/audit/ledger.jsonl` by default; the GitHub Action keeps it on the `niddy-data` branch. A pull request from a fork can't push there or comment with its token, so its audit and report are only in the job summary. A branch protection rule that covers every branch has to leave `niddy-data` out. Each line names the hash of the one before, so two audits appending to the same file at once leave a chain niddy refuses to add to. An audit with no pull request number counts as a run on main, which is the history misses are labelled from, so audit only full runs on main without one.
- The wall-clock estimate is test time avoided times the median ratio of wall-clock to test time in the ledger's full runs. It assumes the selected tests spread over the workers as well as the whole suite does; a small selection often spreads worse, so read it as an upper end.
- Records source files only, unless event recording is on (see [Event recording](#event-recording-opt-in)). Cookie and storage values and typed text are never recorded either way, URLs are kept without their query string, fragment or credentials, and source code is never copied: niddy refuses to write a record or map with a source map's `sourcesContent` in it, and `niddy doctor` fails if any record or saved map holds a line of your source.
- A map's build fingerprint covers the bundler's version, its config files, the tsconfig they extend and the `build` script. A build option set some other way, such as an environment variable or an extra file, counts only if you pass it to `niddy record` with `--build-env` or `--build-input`.

## License

MIT
