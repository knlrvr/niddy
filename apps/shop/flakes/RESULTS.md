# Planted flakes: latest run

Written by `node scripts/flakes.mjs --write`: each test in the flaky storefront ran 20 times, on two workers. Each planted test must both pass and fail.

| Flake | Kind | Test | Failed |
| --- | --- | --- | --- |
| `animation` | animation | applying gear filters confirms them | 9 of 20 |
| `api-race` | race | staff picks show the saved season | 13 of 20 |
| `click-before-ready` | order | reserving a reel confirms the pickup | 9 of 20 |
| `leftover-state` | state | a new shopper has no trip drafts | 14 of 20 |
| `slow-response` | timing | stock check shows the store count | 7 of 20 |
| `time-zone` | environment | the shipping page shows tomorrow as the dispatch day | 11 of 20 |
| not planted |  | saving a trip draft lists it | 0 of 20 |
