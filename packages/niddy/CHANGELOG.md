# Changelog

What changed in each published version of niddy. Versions follow [semantic versioning](https://semver.org): before 1.0, a minor version can break things, and says how under **Breaking**.

## Unreleased

**Recording**

- A test no longer fails with `EISDIR` when it opens `/`, or another folder of the build, on a page with a script written in its HTML.
- Code that only runs in a web worker is no longer left out of a complete record. A worker is read before its page navigates away. Every project file built into a web or service worker counts as loaded, because Chrome can forget a worker's startup code, and a page can terminate a worker before it's read. If a worker that can load more code closes unread, the test is marked incomplete.
- Workers made from a blob are traced to the build. Project files in one Vite inlined (`?worker&inline`) count as loaded, one a library carries in its own code is left out, and any other marks the test incomplete. They used to be left out without a word.
- Every project file built into a shared worker a test starts counts as loaded. Code that only ran in one used to be left out of a record that looked complete.
- A service worker the browser stops before the test ends no longer costs the test 5 seconds and marks it incomplete. Its project files count as loaded from its source map, as for other workers.
- The source maps Vite 7 writes for workers are read: their paths are a folder short, so the worker's files used to be dropped.
- Recording is much faster on apps with big bundles. Working out which files a test ran took up to a second for each read of a page's coverage, and now takes a few milliseconds.

## 0.3.0 (2026-12-27)

**Upgrading**

- A map records the niddy that made it, so after upgrading, pull requests run every test (`map-collector`) until main has a map made by 0.3.0.

**Breaking**

- Playwright 1.61 or later is required (it was 1.49). On older versions event recording doesn't hear from the page and `flake repro --latency` leaves most requests unthrottled, so `niddy doctor` names an older Playwright, and `select --run` and the `flake` commands refuse to run on one. A whole-suite run still works.

**Selection**

- In a monorepo, a change in a package the project doesn't reach selects nothing. A change in one it depends on runs everything under the `workspace-package` rule, and imports that leave the project are followed.

**Explain**

- Network events and console messages are timed by the browser, like actions. They used to be timed when the test process heard of them, which on a busy CI runner could put a response after a click it came before. Recordings made with 0.2.0 and with this version shouldn't be explained together.
- A hypothesis is led by the earliest of its facts that separate failing from passing runs best. An environment leads only when no app hypothesis separates the runs better.
- Environment p-values are corrected for picking the values that failures cluster on.
- Facts about events only failing runs saw because they ran longer (a link prefetch while waiting out an assertion) are dropped.
- What the test's own action did, such as the answer to a request a click sent, doesn't lead over an earlier cause true of as many failing runs.

**Privacy**

- Event recordings also redact private keys, Basic credentials, cloud and SaaS API keys, and password or token `key=value` pairs.

**Other**

- The CLI is type-checked TypeScript (`src/cli.ts`); `bin/niddy.mjs` checks the Node version and loads it.

## 0.2.0 (2026-12-22)

- Explain flaky tests, with opt-in event and state recording:
  - `niddy flake repro` reruns a test, under CPU, latency or worker stress, until it has enough passing and failing runs.
  - `niddy flake explain` lines the runs up and ranks what tells failing runs from passing ones, environments first, each with a Fisher's exact test, a Benjamini–Hochberg correction and a label (strong, suggestive, not enough evidence). `--html` writes a failing run beside a passing one.
  - `niddy flake verify` delays a response against a sham control and says whether that supports the explanation.
  - `niddy flake clusters` groups tests by their most likely explanation and points each group at the files only its tests touch.
- Event recording (`niddyEvents`) redacts URLs, headers, emails, tokens and card numbers, keeps only allowlisted headers, never keeps cookie or storage values, and deletes recordings after 14 days by default.
- Miss labels and pull request reports use `flake repro` history.

## 0.1.0 (2026-12-22)

The first release.

- `niddy/playwright`: a `test` that records which source files each test attempt ran, through Chromium's coverage and the app's source maps.
- `niddy record` saves a run as a map for its commit, with a fingerprint of the build and the lockfile. `niddy map` shows a run or a map.
- `niddy select` picks the tests a branch's changes can affect, with the reason for each, and runs the whole suite when it can't be sure: dependency, config, CSS, asset and server changes, a map from another build, a change that checks the browser, `[run-all]`. It adds the serial groups, hook files and setup projects selected tests depend on, and `--run` runs the selection with Playwright. `--report` writes the pull request report in Markdown or HTML.
- `niddy audit` adds each full run to an append-only ledger with every raw miss, labels misses likely flaky, likely regression or unclear, and gives a 95% upper bound on the miss rate.
- Shadow mode by default, selective mode with a sampled 10% of pull requests audited.
- `niddy doctor` checks the setup and the last run's records, including that no record or map holds source code.
- A GitHub Action that records maps on main, selects and reports on pull requests, and keeps the ledger on a `niddy-data` branch.
