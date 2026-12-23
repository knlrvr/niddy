# Planted flakes: what Explain says

Written by `node scripts/explain-check.mjs --write`: each planted test in the flaky storefront was rerun with `niddy flake repro` until it had 10 passing and 10 failing runs, then explained with `niddy flake explain`. At least 5 of the 6 planted flakes must have the expected explanation first, labelled strong, no planted flake may lead with any other explanation labelled strong, and the noise test must get no explanation.

| Flake | Runs (failed / passed) | Top hypothesis | Label | Evidence | As planted |
| --- | --- | --- | --- | --- | --- |
| `animation` | 10 / 20 | value: click landed on div [testid=dialog-backdrop] | strong | 10 of 10 failing, 0 of 20 passing | yes |
| `api-race` | 15 / 15 | order: response GET /api/picks/saved before response GET /api/picks | strong | 15 of 15 failing, 0 of 15 passing | yes |
| `click-before-ready` | 20 / 10 | order: click button "Reserve" before response GET /api/member | strong | 19 of 20 failing, 0 of 10 passing | yes |
| `leftover-state` | 14 / 16 | value: response GET /api/trip-drafts body | strong | 14 of 14 failing, 0 of 16 passing | yes |
| `noise` | 16 / 14 | order: response GET /brands?_rsc before response GET /guides?_rsc | not enough evidence | 9 of 16 failing, 4 of 14 passing | yes: nothing reported |
| `slow-response` | 10 / 10 | timing: GET /api/stock?sku slower than in passing runs | strong | 10 of 10 failing, 0 of 10 passing | yes |
| `time-zone` | 12 / 28 | environment: browser time zone is America/Los_Angeles or America/New_York | strong | 12 of 12 failing, 0 of 28 passing | yes |
