# Planted flakes: what Explain says

Written by `node scripts/explain-check.mjs --write`: each planted test in the flaky storefront was rerun with `niddy flake repro` until it had 10 passing and 10 failing runs, then explained with `niddy flake explain`. At least 5 of the 6 planted flakes must have the expected explanation first, labelled strong, and the noise test must get no explanation.

| Flake | Runs (failed / passed) | Top hypothesis | Label | Evidence | As planted |
| --- | --- | --- | --- | --- | --- |
| `animation` | 11 / 19 | value: click landed on div [testid=dialog-backdrop] | strong | 11 of 11 failing, 0 of 19 passing | yes |
| `api-race` | 14 / 16 | order: response GET /api/picks/saved before response GET /api/picks | strong | 14 of 14 failing, 0 of 16 passing | yes |
| `click-before-ready` | 36 / 14 | order: click button "Reserve" before response GET /api/member | strong | 35 of 36 failing, 0 of 14 passing | yes |
| `leftover-state` | 20 / 10 | value: response GET /api/trip-drafts body | strong | 20 of 20 failing, 0 of 10 passing | yes |
| `noise` | 15 / 15 | order: response GET /brands?_rsc before response GET /guides?_rsc | not enough evidence | 7 of 15 failing, 2 of 15 passing | yes: nothing reported |
| `slow-response` | 12 / 18 | timing: GET /api/stock?sku slower than in passing runs | strong | 12 of 12 failing, 0 of 18 passing | yes |
| `time-zone` | 11 / 19 | environment: browser time zone is America/Los_Angeles or America/New_York | strong | 11 of 11 failing, 0 of 19 passing | yes |
