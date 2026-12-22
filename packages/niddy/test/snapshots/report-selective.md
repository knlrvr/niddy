## niddy: 3 of 7 tests selected, plus 1 whole test file

Selective mode: pull request #&#8203;3 isn't in the 10% sampled for audit, so the selection runs.

| | |
|---|---|
| Skipped | 3 tests |
| Test time | 1.5 s of 4.1 s avoided |
| Wall-clock | about 405 ms, from 12 timed full runs |
| Audit | 1 raw miss across 4 audits where niddy would have skipped tests (95% upper bound on the miss rate: 75.1%) |
| Misses by label | 0 likely flaky, 1 likely regression, 0 unclear |
| Fallback | the whole suite in 1 of 5 audits (20.0%): dependencies 1 |

### Known flaky in this selection

- `tests/cart.spec.ts` › adds a reel [chromium]: didn't pass cleanly in 2 of 4 main runs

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
