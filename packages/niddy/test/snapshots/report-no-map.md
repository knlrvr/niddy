## niddy: every test runs

| | |
|---|---|
| Audit | 1 raw miss across 4 audits where niddy would have skipped tests (95% upper bound on the miss rate: 75.1%) |
| Misses by label | 0 likely flaky, 1 likely regression, 0 unclear |
| Fallback | the whole suite in 1 of 5 audits (20.0%): dependencies 1 |

### Why everything runs

- No readable map in .niddy/maps. (`no-map`)
