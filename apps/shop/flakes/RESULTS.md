# Planted flakes: latest run

Written by `node scripts/flakes.mjs --write`: each test in the flaky storefront ran 20 times, on two workers. Each planted test must both pass and fail.

| Flake | Kind | Test | Failed |
| --- | --- | --- | --- |
| `animation` | animation | applying gear filters confirms them | 1 of 20 |
| `api-race` | race | staff picks show the saved season | 10 of 20 |
| `click-before-ready` | order | reserving a reel confirms the pickup | 11 of 20 |
| `leftover-state` | state | a new shopper has no trip drafts | 11 of 20 |
| `noise` | noise | the questions page has a heading | 10 of 20 |
| `slow-response` | timing | stock check shows the store count | 8 of 20 |
| `time-zone` | environment | the shipping page shows tomorrow as the dispatch day | 6 of 20 |
| not planted |  | saving a trip draft lists it | 0 of 20 |
