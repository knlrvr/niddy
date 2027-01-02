<p align="center">
  <img src="niddy.png" alt="niddy" width="720">
</p>

<p align="center">
  <strong>Run the Playwright tests your change touched. Prove you skipped the rest safely. Explain the ones that flake.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/niddy"><img src="https://img.shields.io/npm/v/niddy?color=e0622f" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.18-brightgreen" alt="Node 22.18 or later">
  <img src="https://img.shields.io/badge/playwright-%E2%89%A51.61-2EAD33" alt="Playwright 1.61 or later">
</p>

---

niddy records which of your source files each Playwright test actually runs in the browser. From that map it does three things:

- **Selects.** It picks the tests a pull request can affect, plus everything they depend on, and runs the whole suite whenever it can't be sure.
- **Audits.** It checks full runs against what it would have skipped, so every miss stays on the record, with a 95% upper bound on the miss rate.
- **Explains.** It reruns a flaky test until it has passing and failing runs to compare, then tells you what most likely separates them, and how strong the evidence is.

No hosted service, no account. Everything lives in your repository and your CI.

**No AI, either**. Test selection and flake analysis should be explainable: when niddy gives you a result, you should be able to trace why. LLM calls, AI-written analysis and official MCP servers or agent plugins will not be considered.

Of course, you're free to use niddy's output however you like, including with your own AI tools. If you'd rather fork niddy and build an agentic tool, that's ok, too!


> **Status: prototype (0.3).** Recording, selection, the audit, reports, the GitHub Action and flaky-test analysis all work and are tested against known answers. Expect changes between minor versions. See [Known limits](#known-limits).

## Contents

- [Quickstart](#quickstart)
- [Selecting tests](#selecting-tests)
- [The audit](#the-audit)
- [In GitHub Actions](#in-github-actions)
- [Explaining flaky tests](#explaining-flaky-tests)
- [Commands](#commands)
- [Configuration](#configuration)
- [Privacy and security](#privacy-and-security)
- [Performance](#performance)
- [Known limits](#known-limits)
- [Working on niddy](#working-on-niddy)

## Quickstart

You need Node 22.18 or later, `@playwright/test` 1.61 or later with tests running in Chromium, and a build that writes source maps.

```sh
npm install -D niddy
```

**1. Import `test` from niddy** in each test file, in place of `@playwright/test`:

```ts
import { test, expect } from 'niddy/playwright';

// Already have fixtures? Combine them:
import { mergeTests } from '@playwright/test';
import { test as niddy } from 'niddy/playwright';
export const test = mergeTests(myFixtures, niddy);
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
npx niddy doctor   # checks the setup, counts the recorded tests, confirms no record holds your source
npx niddy map      # each test with the files it ran, then each file with its tests
```

```
niddy map: run "snapshot", 16 tests, 10 source files

tests/docs.spec.ts › each quickstart code block copies its own text
    src/docs.ts  (loaded only)
    src/shared/chrome.ts
...
Tests per source file:
      5  src/docs.ts
     16  src/shared/chrome.ts
```

"Loaded only" means the file's module code ran, but none of its functions did.

## Selecting tests

On main, after a full run, save the map for the commit. On a branch, let niddy pick:

```sh
npx niddy record                    # on main: .niddy/maps/<commit>.json.gz
npx niddy select --base main        # on a branch: list the tests its changes can affect, with reasons
npx niddy select --base main --run  # ...and run them, exiting with Playwright's code
```

`select` finds the map at the branch's merge base with `main`. Anything after `--` goes to Playwright, and `--json` gives the selection as data.

### What gets selected

1. **Tests that ran a changed file**, from the map.
2. **Tests of files that import a file the map doesn't know**, such as a new file, a type-only file or a CSS module, found by a static import scan. A changed test helper selects every test file that imports it.
3. **What those tests depend on**, read from `playwright test --list` and the test files: the rest of a serial group, the whole file when it has `beforeAll`, `afterAll`, `mode: 'serial'` or a worker-scoped fixture, and the projects a selected project depends on, with their teardowns.
4. **Other browsers.** niddy records Chromium only, so a test selected in Chromium is also selected in every Firefox and WebKit project. A changed file that branches on the browser (user agent, engine globals, vendor prefixes, `@supports`) runs every test in those projects.
5. **Tests tagged `@smoke`**, always.

Docs (READMEs, licences, changelogs, `docs/`) select nothing.

In a monorepo, a change in another package selects nothing if the project doesn't reach that package. A package is reached if:

- the project depends on it, directly or through other packages;
- the map knows files in it;
- a project file imports it by path;
- the project's code or `package.json` names it (outside comments), as a `webServer` command that starts it would.

Files outside every package, such as the repo root's CI workflow, follow the usual rules.

### When everything runs

niddy fails safe: when it can't be sure, it runs the whole suite and says which rule fired.

- **Changes it can't see through:** dependencies, the lockfile, build, env or test config, global CSS, public assets and server code. That includes a browser file that server code also imports, since the map only knows its browser side.
- **A package the project depends on,** in a monorepo, when the map doesn't know the changed file. Its code can run in the tests, on the server or in the build. The rule is `workspace-package`, or `niddy` for niddy itself in its own repository.
- **A map that no longer matches:** a different build fingerprint (naming the input that changed), lockfile, niddy version or installed Playwright. After a run, niddy also compares the browser and how the build wrote its source maps with the map's.
- **When you ask:** `[run-all]` in a commit message or the pull request title, or the `niddy: run-all` label. niddy reads them from `NIDDY_PR_TITLE` and `NIDDY_PR_LABELS`, or from the pull request event in GitHub Actions.

### Shadow mode, then selective mode

niddy starts in **shadow mode**: `select --run` shows its pick but runs the whole suite, so every run can be audited. Once the audit has convinced you, set `mode: 'selective'` in [`niddy.config.ts`](#configuration). In selective mode it runs only the pick, except on 10% of pull requests (`auditShare`), chosen by a hash of their number, which still run everything for the audit.

### Reports

`select --report <file>` writes a pull request report: the selected tests and why, the skipped ones, time saved, the audit's misses and upper bound, the fallback rate, and known-flaky tests in the selection. Name the file `.html` for a self-contained page that works offline, and give `--report` twice for both.

`select` and `audit` print the test time the selection skips. Once the ledger has 10 timed full runs, they also estimate the wall-clock time saved.

## The audit

Skipping tests is only safe if you can check it. After a full run:

```sh
npx niddy audit --base main
```

This adds a line to an append-only ledger, `.niddy/audit/ledger.jsonl`: the selection niddy would have made, the run's result, and every failure in a test it would have skipped (a **raw miss**).

- **Labels.** Each raw miss is labelled *likely flaky*, *likely regression* or *unclear*, from the test's earlier runs on main and from [`flake repro`](#explaining-flaky-tests) if it has seen the test both pass and fail. Labels go in a file of their own, and the raw count is always shown beside them.
- **Upper bound.** Each audit prints an exact 95% upper bound on the miss rate (the share of audits that would have skipped tests and had a miss), and how often niddy would have run the whole suite instead.
- **Tamper-evident.** Each line carries the hash of the line before, so an edited or removed line, or two audits appending at once, is caught.

## In GitHub Actions

[`action.yml`](action.yml) is a GitHub Action with one `command` input. One workflow, two jobs:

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

| Command | What it does |
|---|---|
| `record` | Saves the run as the commit's map on the `niddy-data` branch, keeping the newest 200 (`keep-maps`). |
| `select` | Fetches the maps and the ledger, then runs the selection, or the whole suite in shadow mode or on a pull request sampled for audit. Writes the report to the job summary, uploads the HTML report as the `niddy-report` artifact, and with `comment: true` keeps one pull request comment up to date. A full run is added to the ledger, so pull request audits need no job of their own. |
| `audit` | Adds main's full run to the ledger. |

- **`niddy-data`** holds no code: one folder per project (`working-directory`) with `maps/` and `audit/`. niddy creates it on the first save and only ever adds commits. If another job pushed first, it fetches again and redoes its change, so no ledger line is lost.
- **Other inputs:** `base`, `data-branch`, `run`, `playwright-args` and `report-retention-days` (14 by default).

niddy's own repository runs its site's suite through the action in shadow mode ([`.github/workflows/niddy.yml`](.github/workflows/niddy.yml)).

## Explaining flaky tests

Four commands take a flaky test from "it fails sometimes" to a specific, testable explanation.

```sh
npx niddy flake repro   "checkout pays by card"                  # 1. collect passing and failing runs
npx niddy flake explain "checkout pays by card" --html why.html  # 2. compare them
npx niddy flake verify  "checkout pays by card"                  # 3. test the explanation
npx niddy flake clusters                                         # 4. group flaky tests by cause
```

A test is named by its ID, its title, or part of its title.

### 1. Reproduce: `flake repro`

Reruns one test in batches of 10 (`--batch`), each its own Playwright run with `--repeat-each` and no retries, until it has 10 passing and 10 failing runs (`--min`) or 100 attempts (`--max`). [Event recording](#event-recording) is on for these runs even when your config leaves it off.

| Option | Effect |
|---|---|
| `--cpu <rate>` | Slows the CPU that many times, through the DevTools Protocol |
| `--latency <ms>` | Adds latency to every request |
| `--workers <n>` | Runs more workers alongside |
| `--whole-file` | Runs the test's whole file, for a flake that depends on the tests before it |

Batches are listed in a flake manifest, `.niddy/flakes/<test ID>.json`, with their stress. Batches from earlier runs under the same setting count toward the target, and passing and failing runs are only ever compared under the same setting.

### 2. Explain: `flake explain`

Lines the runs up step by step (a window opens at each action and each `test.step`) and turns each run into facts:

| Kind | Example |
|---|---|
| Environment | browser time zone is America/Los_Angeles or America/New_York |
| Order | click button "Reserve" before response GET /api/member |
| Timing | GET /api/stock?sku slower than in passing runs |
| Value | response GET /api/trip-drafts had body a4f1428b |
| State | ran after test … in the same worker |
| Presence | no response GET /api/session |

Facts true of nearly the same runs are grouped, and the groups are ranked by how much more common they are in failing runs. A group is led by the fact that happened first in its failing runs, since a later one can be a consequence of it: a test waiting out a timeout makes later requests look slow. What a failing run saw only because it went on longer isn't a fact at all: an event after its last action that most passing runs without it had ended before reaching, such as a link prefetch that passing runs, already finished, never got back. For the same reason, no group ranks above one that happened earlier and separates the runs at least as well. And what the test's own action did, such as the answer to a request a click sent, never leads over an earlier cause true of as many failing runs: a click just in time can still have its request arrive late, so the answer can separate the runs a little better than the click, but it's what the click did, not why. **Environments come first**: if failures cluster on one time zone, runner or build, that leads, above any fact about the app, unless an app fact separates failing from passing runs better. A real environment cause separates them at least as well as anything it leads to, so this only keeps a partial correlate, such as a worker slot chance favoured, from outranking a better answer.

```
Environment: worker slot varied, and no value of them tells failing runs from passing ones.

Most likely explanation (strong): click button "Reserve" before response GET /api/member.
Evidence: 15 of 15 failing runs, 0 of 15 passing runs. q = 3.5e-7; holds in 3 of 3 batches; 5 linked facts.
```

With hundreds of candidate facts, some look telling by chance. So each group gets a one-sided Fisher's exact test, the test's groups a Benjamini–Hochberg correction (environment groups among themselves, the rest among themselves), and a label:

| Label | When |
|---|---|
| **strong** | q under 0.05, at least 50 points more common in failing runs, holding in at least 2 separate executions, one of them a `flake repro` batch |
| **suggestive** | q under 0.05 and at least 50 points more common, but not yet holding in 2 executions or reproduced. The output says what's missing |
| **not enough evidence** | Anything else, and everything while either side has fewer than 10 runs |

A label rates the evidence, not the cause: "strong" means the fact reliably separates failing runs from passing ones, so niddy says "most likely explanation", never "root cause". A test that fails at random gets no explanation at all.

`--html <file>` writes the explanation as a self-contained page: a failing run beside a passing one, lined up by window, with the deciding events highlighted. `--setting` picks which stress setting to compare, and `--json` gives everything as data.

### 3. Verify: `flake verify`

Tests an explanation by intervening. It delays one response by `--ms` (500): by default the one the explanation names, or the one you name with `--delay "GET /api/session"`. Delayed batches alternate with control batches (`--runs` 30 each, `--batch` 5). The controls get the same request routing with no delay, because routing alone slows a page slightly.

If the delay makes the test fail significantly more often (p under 0.05, and at least 15 points more), the explanation is **supported**; otherwise **not supported**. That's evidence, never proof: a delay can break a test another way, and verify warns when the control already fails so often there's no room to fail more.

### 4. Cluster: `flake clusters`

Explains every test with repro runs and groups those whose explanations read the same, such as `order: response GET /api/session before click button "Checkout"`. Clusters are ranked by tests affected times failure rate, so one cause behind several flaky tests comes first. With a coverage map (`--map`, or the newest in `.niddy/maps`), each cluster names the files all its tests touched and no stable test did: where to look first.

### How it connects

A miss in a test that `flake repro` has seen both pass and fail is labelled *likely flaky* in the audit. The pull request report marks it as known flaky, with its repro counts and its most likely explanation.

## Commands

| Command | What it does |
|---|---|
| `niddy doctor` | Checks the setup and the last run's records |
| `niddy map` | Shows each test and the files it ran (`--map <file>` reads a saved map) |
| `niddy record` | Saves the run as a map for the commit (`--build-input`, `--build-env` add build inputs) |
| `niddy select --base <branch>` | Lists the tests a branch can affect; `--run` runs them; `--report` writes the report |
| `niddy audit --base <branch>` | Logs a full run's would-be misses to the ledger |
| `niddy flake repro <test>` | Reruns a test until it has passing and failing runs to compare |
| `niddy flake explain <test>` | Ranks what separates its failing runs from its passing ones |
| `niddy flake verify <test>` | Delays a response and checks whether the test fails more often |
| `niddy flake clusters` | Groups flaky tests by their most likely explanation |
| `niddy help` | Every command and option |

## Configuration

### `niddy.config.ts`

Optional, next to your Playwright config:

```ts
import { defineConfig, defaultDocs } from 'niddy/config';

export default defineConfig({
  mode: 'selective',                      // 'shadow' (default) runs everything; 'selective' runs the pick
  auditShare: 0.1,                        // in selective mode, the share of pull requests audited with a full run
  alwaysRunTags: ['@smoke'],              // tests with these tags run in every selection (default)
  docs: [...defaultDocs, 'handbook/**'],  // files that select nothing when they change; replaces the defaults
  runEverything: ['src/flags/**'],        // files that run the whole suite when they change (default: none)
});
```

### Fixture options

Set in Playwright's `use`, typed with `defineConfig<NiddyOptions>()`:

| Option | Default | What it is |
|---|---|---|
| `niddyDistDir` | `'dist'` | The built app and its source maps |
| `niddyPublicPath` | `'/'` | The URL path the build is served at (`'/_next/'` for Next.js) |
| `niddySourcePrefix` | `'src/'` | Only source files under this prefix are recorded |
| `niddyOutDir` | `'.niddy'` | Where records go |
| `niddyEvents` | `false` | [Event recording](#event-recording), for flake analysis |

### Event recording

Off unless you set `niddyEvents` (`flake repro` turns it on for its own runs). It records actions, navigations, request and response metadata, console messages, page errors, `test.step` boundaries, and cookie and storage key names, all redacted before they're written.

```ts
use: {
  niddyEvents: {
    headers: ['content-type', 'x-request-id'], // default: content-type, content-length, cache-control
    bodies: ['/api/flags'],                     // URL path globs whose response text is kept, up to 4 KB
    hashBodies: true,                           // hash fetch and XHR bodies (default)
    retainDays: 7,                              // default 14
    redact: { text: (s) => s.replace(/ACCT-\d+/g, '<account>') },
  },
}
```

- **Never stored:** cookie and storage values (only whether they changed), typed characters (only named keys such as Enter), query parameter values, and the `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` headers, which niddy refuses to keep.
- **Redaction order:** your hooks (`url`, `header`, `text`, `body`) see each raw value first. niddy's rules then run on whatever they return, so no hook can undo them: URLs lose query values, fragments and credentials, and these are replaced: emails, card numbers, PEM private keys, Basic and Bearer credentials, JWTs, AWS, Stripe, Slack, GitHub and Google keys, values of `password`, `secret`, `token`, `api_key` and similar `key=value` or JSON pairs, and other long secrets. Phone numbers, IP addresses and other personal data aren't matched; remove them with a hook. A hook that throws fails closed.
- **Policy:** each recording carries a policy ID covering the settings, your hooks' code and niddy's rules. Runs are only compared under the same policy.
- **Scope:** the test's own context, and in it only the top frame's actions and storage.

## Privacy and security

niddy stores which files each test ran, not what's in them. It refuses to write a record or map containing a source map's `sourcesContent`, and `niddy doctor` fails if any record or saved map holds a line of your source. By default it doesn't record requests, headers, cookies, storage, console messages, screenshots or page text. CI artifacts get downloaded, shared and kept, so this section is written as if the wrong person will read them.

<details>
<summary><strong>What every file holds</strong></summary>

| File | Where | What's in it |
|---|---|---|
| Records | `.niddy/runs/<run>/*.json`, one per test attempt | The test's ID, file, title path, project and tags. The attempt's retry, status, duration, start time, worker, shard, and the tests that ran before it in its worker. The source files it ran, and the URLs of scripts niddy couldn't map, cut to scheme, host and path. niddy's own recording errors, with URLs cut the same way. Page and coverage-read counts, how the source maps named files, and the Playwright and browser versions. The environment: OS and kernel release, CPU architecture, model and count, memory, Node version, the test process's time zone and locale, the CI provider, GitHub Actions' runner OS, image and hosting, the build (`NIDDY_BUILD`, or the commit CI built), and the worker count; never the host name, user name or other environment variables. Where its event recording is, and the stress `flake repro` ran it under |
| Maps | `.niddy/maps/<commit>.json.gz` | The commit, whether the tree had changes, the repository as host/owner/name (never a remote URL), the run name, and the Playwright, browser and niddy versions. The lockfile's path and SHA-256. The build fingerprint: each input's name with the SHA-256 of its contents or value. How the source maps named files. Each test's ID, file, title path, project, tags, status, duration, attempt count and source files, then each file with its tests |
| Map index | `maps/index.json`, on the data branch only | The commits that have a map there |
| Ledger | `.niddy/audit/ledger.jsonl` | One line per audit: when, the commit, base branch, merge base, map commit, pull request number and run name. The selection niddy would have made, with the reasons for a whole-suite run (quoting the pull request title when it asked for one). Result counts and times, each test's outcome, each raw miss, and the hash of the line before |
| Labels | `.niddy/audit/classifications.jsonl` | One line per raw miss: the label, its reason, the counts it rests on (main runs, and `flake repro` runs), the ledger line's hash and the test's ID |
| Event recordings | `.niddy/runs/<run>/events/*.json`, only with event recording on | The test's ID, the redaction policy, and timed events: pages, navigations, loads, requests and responses (method, URL as scheme, host, path and query parameter names, resource type, status, duration, allowlisted headers, a hash and size of fetch and XHR bodies, and the text of bodies you name), console messages, page errors with five stack lines, `test.step` boundaries, and actions (type, a named key, and the target's tag, role, test ID, id, name, input type and button or link label). Cookie and storage key names with whether each was there at the start and end and changed. The browser's time zone, locale and UTC offset |
| Flake manifests | `.niddy/flakes/<test ID>.json` | The test's ID, file, title path and project, and each repro batch: run name, stress, scope, start time and counts. Beside it, the test list repro hands Playwright |
| Explain reports | the file `flake explain --html` names | The test's title and project, run counts, environment values, record file names, the hypotheses, and two runs' events as Explain keys them, with their times |
| Test list | `.niddy/test-list.txt` | The selected tests' projects, files and titles, for Playwright's `--test-list` |
| Reports | the files `select --report` names; `.niddy/report.md` and `.html` in the action | The selection and why, time saved, the audit's counts and upper bound, the fallback rate, and known-flaky tests with their failures and most likely explanation |

niddy's terminal and CI output holds the same kinds of things: paths, titles, projects, reasons, counts and times. It never prints environment variables, tokens or file contents. Playwright's own reports, traces, screenshots and videos aren't niddy's: your Playwright config decides what they hold.

</details>

<details>
<summary><strong>Who can read it</strong></summary>

- **`.niddy/` on your machine or a CI runner:** whoever can read that folder. Add it to `.gitignore`. A runner's copy goes when the job ends.
- **The `niddy-data` branch:** anyone who can read the repository, which for a public repository is everyone. Its history keeps every map and ledger line ever saved, including maps pruned from its tree.
- **The job summary and log:** anyone who can see the repository's Actions runs.
- **The `niddy-report` artifact:** anyone who can see the run and download its artifacts.
- **The pull request comment:** anyone who can read the pull request.

</details>

<details>
<summary><strong>How long it's kept</strong></summary>

| What | Kept |
|---|---|
| Records | Until the next run with the same name starts (the global setup deletes them first) |
| Event recordings | With their record, and at most 14 days (`retainDays`) in any run folder |
| Test list | Until the next `select --run` |
| Flake manifests, and the runs of `flake repro` and `flake verify` (`runs/flake-*`, `runs/verify-*`) | Until you delete them. Their event recordings go after `retainDays` |
| Maps in `.niddy/maps/` | Until you delete them |
| Maps on `niddy-data` | The newest 200 in the tree (`keep-maps`); older ones stay in its history |
| Ledger and labels | For good: the miss rate and its upper bound come from all of it |
| The `niddy-report` artifact | 14 days (`report-retention-days`) |
| Job summary and log | Your repository's log retention |
| The pull request comment | Until someone deletes it. niddy edits its one comment rather than adding more |

To remove everything the action saved, delete the `niddy-data` branch. The ledger then starts from nothing, so the miss rate is unknown until new audits build up. Clones and forks that fetched the branch keep their copy.

</details>

<details>
<summary><strong>Threat model</strong></summary>

- **Secrets in logs and files.** Secrets turn up in URLs, so niddy keeps URLs without query strings, fragments or credentials. A script URL's path is kept, so a secret in a path would be stored. Test titles, paths and project names are stored and printed as written: keep secrets and customer data out of them. `record --build-env` stores a SHA-256 of each value, which anyone who can guess the value can check, so list build settings there, not secrets. In the action, the token reaches niddy as an environment variable, which GitHub masks, and git pushes with the credentials `actions/checkout` set up, never a token in a URL.
- **Event recordings.** niddy's rules match patterns, so a secret with no recognizable shape and no telling key (a short password echoed to the console on its own, a name in a button label) is kept unless your hook removes it. A body hash can't be reversed, but a short predictable body (`{"admin":true}`) can be guessed and checked; set `hashBodies: false` if that matters. The page can see niddy's `__niddyEvent` binding and send it made-up actions, the same trust as the rest of a run.
- **Untrusted test content.** The app and tests run whatever the branch says, and they produce the records, so an audit is only as trustworthy as the code that ran. Labels learn only from main's runs. The ledger's hash chain catches accidents, not people: someone who can push to `niddy-data` can rewrite the whole chain. Titles and paths are escaped in both reports; the HTML report has no scripts, links or images, and a title in the Markdown report can't add a link, image or markup, mention anyone or reference an issue.
- **Pull requests from forks.** GitHub gives them a read-only token and no secrets, so niddy can't push to `niddy-data` or comment; it says so and leaves the report in the job summary. Don't run niddy from `pull_request_target`, which would run a fork's tests with your write token and secrets.
- **Public repositories.** The data branch, job summaries, artifacts and comments hold nothing beyond test titles, paths and results, as long as those are fit to publish.

</details>

## Performance

`npm run budget` measures niddy's cost on three apps and fails if one misses a target. CI runs it weekly, and on pull requests that change how niddy records or selects. `npm run budget -- --readme` rewrites the table below from a run (`-- 15 --readme` for 15 runs each way).

<!-- budget -->
Medians of 15 runs each way, on Apple M4 (10 CPUs, macOS), Chrome 161, Node 22:

| Measure | Storefront | Site | Coverage lab | Target |
|---|---|---|---|---|
| Attempts per run | 85 | 16 | 32 |  |
| Recording overhead, suite wall time | +9.8% (6.68 → 7.33 s) | +2.4% (2.39 → 2.45 s) | +111.5% (4.74 → 10.02 s)* | under 10%, 15% in CI |
| Added to a test, median | 31 ms | 13 ms | 8 ms |  |
| Selection time (`niddy select`, start to finish) | 433 ms | 387 ms | 148 ms | under 5.00 s |
| of which Playwright's test list | 272 ms | 241 ms | 0 ms |  |
| Map lookup | 22 ms | 22 ms | 22 ms | under 250 ms |
| Reading a 1,000-audit ledger | 13 ms | 5 ms | 6 ms |  |
| Report time (Markdown and HTML) | 5 ms | 3 ms | 2 ms | under 100 ms |
| Map size per commit, gzipped | 6.2 KB | 1.7 KB | 2.5 KB | under 256 KB |
| Maps on `niddy-data` at `keep-maps` 200 | 1.2 MB | 0.3 MB | 0.5 MB |  |
| One ledger line | 5.7 KB | 1.6 KB | 2.4 KB |  |
| `niddy record` | 91 ms | 89 ms | 87 ms |  |

<sub>*The coverage lab is the recorder's worst cases on purpose, so it isn't held to the target. One test waits out a 5 s timeout for a service worker the browser stopped.</sub>
<!-- /budget -->

- For each app, the budget alternates suite runs with recording off and on, 5 each by default and 15 for this table, after a warm-up. It then records a map, audits a run with one changed file against a ledger of 1,000 audits (about a year of a busy repository), and times `select --timings` writing both reports.
- The storefront's overhead is close to the line, and five runs can land a point or two either way, so use more (`npm run budget -- 15`) before trusting a small change.
- CI's runners are slower and noisier than a laptop, so CI measures 10 runs each way and holds overhead to 15%. On GitHub's 4-CPU runners the storefront measured +13.6% (18.26 → 20.73 s), and every run with recording on was slower than every run with it off. The table for each run is in its summary.
- Selection time is almost all Playwright listing the suite, which niddy needs to see how tests depend on each other. The rest is under 200 ms.

## Known limits

**Recording**

- Playwright 1.61 or later. On 1.56 event recording never hears from the page, and through 1.60 `flake repro --latency` leaves most requests without the latency; CI runs the suites at 1.61 on Node 22 to keep that floor true. `niddy doctor` names an older Playwright, and `select --run` and `flake repro` refuse to run on one, though a whole-suite run still works.
- Chromium only: coverage comes from the Chrome DevTools Protocol. niddy turns off Chrome's RenderDocument feature during tests, because it discards a page's coverage on navigation.
- Browser code only. Next.js server components never reach the browser, so they're never in a record.
- Every project file built into a web or service worker counts as touched, whether or not it ran, which can select an extra test: Chrome can forget a worker's startup code, and a page can terminate a worker before niddy reads it. If a terminated worker could load other scripts, the test is marked incomplete and always runs. So is a test with a worker made from a blob that niddy can't trace to a source map in the build or to a package in `node_modules`, such as code the page puts together as it runs. Shared workers aren't recorded, and don't mark the test incomplete yet.
- Coverage is per function: if a minifier inlines a small module into a function that ran, the module counts as run.
- Recording adds about 9% to the storefront suite and about 20 ms per test, so a suite of very short tests pays more in proportion.
- Pages made outside the test's own context, such as one a serial group shares from `beforeAll`, are recorded, but whatever runs in them between tests goes to the next test's record. Selection runs such groups whole anyway.
- Verified on Vite apps and a Next.js App Router app built with Turbopack, with one and two parallel workers, and with retries.

**Selection**

- `select --run` and `flake repro` use Playwright's `--test-list`. A test whose title holds `›`, a line break, or leading or trailing spaces can't be listed, so its whole file runs.
- A file the map doesn't know selects through its importers only if every chain of importers reaches a known file or a test. Otherwise, or if Playwright can't list the suite, everything runs.
- Browser branches, hooks, serial mode and worker fixtures are found by scanning source text, so one written another way (a feature test on an engine-only API, a fixture from a package) isn't seen. The import scan follows relative imports and tsconfig `paths`, including ones that leave the project, but it doesn't scan the files out there for their own imports. It doesn't follow imports between monorepo packages by name.
- Whether the project reaches another package is judged from `package.json` dependencies, the map, imports by path and names in the project's code. A package reached some other way, such as a server a CI script starts or a deployed URL, needs a `runEverything` glob.
- Server code is found by location (route handlers, middleware, `api/`, `server/`, `*.server.*`, unknown Next.js app router files) and by `'use server'`, `server-only` and `getServerSideProps`. Changing a module that server code imports runs everything, unless the import goes through a `'use client'` module. Server code written or placed another way isn't recognised, so a change to a module it shares with the browser selects only the tests that ran it in the browser.
- Markdown inside the project counts as code unless it's README-style or under `docs/`, because an app can read Markdown on the server. Add globs to `docs` to change that.
- The build fingerprint covers the bundler's version, its config, the tsconfig it extends and the `build` script. Other build inputs count only if passed to `niddy record` with `--build-env` or `--build-input`.

**Audit and the action**

- The ledger is a local file; the action keeps it on `niddy-data`. A branch protection rule covering every branch must leave `niddy-data` out. Two audits appending to one file at once leave a chain niddy refuses to extend.
- An audit with no pull request number counts as a run on main, which is what labels learn from, so audit only full runs on main without one.
- The wall-clock estimate assumes the selection spreads over workers as well as the whole suite does. A small selection often spreads worse, so read it as an upper end.
- The action is tested against a local git remote and runs on niddy's own repository, which hasn't had pull requests from forks yet.

**Explain**

- Validated on six flakes planted in one storefront, plus a test that fails at random (`npm run explain:check -w apps/shop`), not yet on real flaky tests and the commits that fixed them.
- It can only compare what varied in its runs. `flake repro` on one machine varies the worker and whatever the tests set, so a flake tied to one CI runner shows up only in runs from more than one.
- Environment facts pick the values failures cluster on after seeing them, so each one's p-value is multiplied by the number of value sets it was picked from, and a value needs at least 3 runs. That's conservative: an environment with many values needs more runs to reach a label.
- It sees requests, responses, actions, console messages and errors, all timed by the browser, but not when the page's own code ran. A race the page loses inside its JavaScript (the response is in, but not yet read when the click comes) shows only through what else was slow at the time, so Explain may name that instead.
- `flake repro` throttles a page the test opens later (a popup) once Playwright reports it, so that page's first request can go unthrottled.
- `flake verify` only delays responses. On the planted flakes it supports the race and slow-response explanations, says "not supported" for the early click (its control already fails 26 times in 30), and can't act on a time zone or a misplaced click.
- Event recording covers the test's own context and its top frame. `test.step` is seen only on niddy's own `test`, not one made with `mergeTests()`. Accessibility snapshots aren't recorded.

## Working on niddy

```sh
git clone https://github.com/knlrvr/niddy.git
cd niddy
npm install                        # also builds packages/niddy into dist/
npx playwright install chromium    # or: export CHROME_PATH=/path/to/chrome
npm run demo                       # build the site, run its suite with niddy, print the map
```

| Path | What it is |
|---|---|
| [`packages/niddy`](packages/niddy) | The package: the Playwright fixture (`niddy/playwright`), the config helper (`niddy/config`) and the `niddy` CLI. TypeScript that Node runs directly, built to `dist/` for publishing and for the apps. |
| [`apps/site`](apps/site) | niddy's website and its first real test suite, run selectively in CI and through the action in shadow mode. Its landing page shows the storefront's real map and selections. |
| [`apps/shop`](apps/shop) | A Next.js storefront (22 routes, 85 tests) with 44 injected faults that selection must catch, and six planted flakes Explain must explain. |
| [`apps/coverage-lab`](apps/coverage-lab) | 31 tests with hand-checked answers: navigations, web and service workers, cross-site iframes, shared pages and retries. Proves the recorder is complete, or says when it isn't. |
| [`scripts/budget.mjs`](scripts/budget.mjs) | The [performance budget](#performance). |

| Check | Command |
|---|---|
| Unit tests | `npm run unit` |
| Types | `npm run typecheck` |
| Recorder against known answers | `npm run lab` |
| Storefront suite and selection checks | `npm run shop` |
| Selection catches every injected fault | `npm run faults -w apps/shop` |
| Planted flakes pass and fail | `npm run flakes -w apps/shop` |
| Explain explains the planted flakes | `npm run explain:check -w apps/shop` |
| Site suite | `npm test` |
| Performance budget | `npm run budget` |

The root scripts build the package first. After changing its source, run `npm run build` before an app's own scripts.

Releases: move the changes under Unreleased in [`CHANGELOG.md`](packages/niddy/CHANGELOG.md) to a heading for the new version, set that version in `packages/niddy/package.json`, merge, then tag the merge commit on main with `v<version>` and push the tag. [`release.yml`](.github/workflows/release.yml) checks the tag against the package version and the changelog, runs the checks, publishes to npm with provenance, and makes a GitHub release from the changelog section.

## License

[MIT](LICENSE)
