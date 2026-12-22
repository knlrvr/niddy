## niddy: 3 of 7 tests selected, plus 1 whole test file

Shadow mode: the whole suite runs, and the selection is what selective mode would have run.

| | |
|---|---|
| Skipped | 3 tests |
| Test time | 1.5 s of 4.1 s selective mode would avoid |
| Wall-clock | not estimated until the audit has 10 timed full runs (it has 0) |
| Audit | 0 raw misses; no audit yet where niddy would have skipped tests, so nothing is known about the miss rate |
| Fallback | no audits yet |

### Known flaky in this selection

None known: no selected test has passed on retry or failed only sometimes in the audit's main runs.

### Selected (3 tests, 1 whole file)

| Test | Why |
|---|---|
| `tests/search.spec.ts` (whole file) | the test file changed |
| `tests/auth.setup.ts` › sign in [setup] | a setup project the selected tests depend on |
| `tests/cart.spec.ts` › adds a reel [chromium] | touched src/lib/money.ts (modified); touched src/cart.ts (modified) |
| `tests/home.spec.ts` › shows the headline @&#8203;smoke [chromium] | tagged @&#8203;smoke, which always runs |

### Skipped (3)

<details><summary>The tests no changed file reaches</summary>

- `tests/cart.spec.ts` › shows the total [chromium]
- `tests/faq.spec.ts` › opens an answer [chromium]
- `` tests/odd `name`.spec.ts `` › price \| with tax [chromium]

</details>
