# Fault injection results

Written by `npm run faults -w apps/shop -- --write`: each fault in this folder was applied to the
storefront with the changes that added this file (commit 32a9273a2afa in a local clone), the whole suite ran, and `niddy select` picked tests for
the patch. A fault is safe when every test that failed was selected. Node 22.23.4,
Playwright 1.66.1, 2026-12-23.

42 of 42 counted faults had every test that caught them selected. 30 of them were caught by a selection narrower than the suite (a median of 10 of 85 tests); the other 12 were caught because niddy ran every test. 2 weren't counted: 1 undetectable (no test fails: gaps in the storefront's suite), 0 caught by the build, 1 caught when the server wouldn't start.
Self-check: with a catching test taken out of a selection, the harness reports a miss.

| Fault | Area | What it breaks | Tests that caught it | niddy would run | Result |
|---|---|---|---|---|---|
| api-gift-card-path | API client | The API client checks gift cards at /api/giftcard, which doesn’t exist. | 2 | 10 of 85 (10 tests, 0 whole files) | selected |
| api-return-drops-reason | API client | The API client sends a return request without its reason. | 1 | 10 of 85 (10 tests, 0 whole files) | selected |
| api-return-status-unencoded | API client | The API client asks for a return’s status without its ID. | 2 | 10 of 85 (10 tests, 0 whole files) | selected |
| api-sign-in-swaps-fields | API client | The API client sends the password as the email and the email as the password. | 1 | 10 of 85 (10 tests, 0 whole files) | selected |
| cart-adds-one-at-a-time | utility | Adding to the cart adds one, whatever quantity was picked. | 3 | 85 of 85 (85 tests, 2 whole files) | selected |
| cart-badge-counts-lines | shared component | The cart badge counts lines instead of items: three reels show as (1). | 2 | 85 of 85 (84 tests, 2 whole files) | selected |
| cart-never-clears | utility | Placing an order leaves the cart full. | 1 | 85 of 85 (85 tests, 2 whole files) | selected |
| cart-removes-first-line | shared component | Remove in the cart removes the first line, whichever was clicked. | 1 | 12 of 85 (8 tests, 1 whole file) | selected |
| catalog-price | server data | The surf rod’s price in the catalog changes from $189 to $199. | 1 | all 85: everything (server-code) | selected |
| compare-limit-two | utility | The compare tray holds two products instead of three. | 1 | 27 of 85 (21 tests, 2 whole files) | selected |
| contact-message-20-characters | utility | The contact form wants 20 characters where it says 10. | 1 | 7 of 85 (7 tests, 0 whole files) | selected |
| countdown-never-ends | utility | A deal that has ended still counts down. | 1 | 6 of 85 (6 tests, 0 whole files) | selected |
| deleted-countdown | deleted file | src/lib/countdown.ts is deleted and its code moved into the countdown component, which forgets the days. | 1 | 6 of 85 (6 tests, 0 whole files) | selected |
| deleted-size-guide | deleted file | src/lib/size-guide.ts is deleted, and the size guide always says to ask in store. | 1 | 9 of 85 (6 tests, 1 whole file) | selected |
| deleted-wishlist-store | deleted file | src/lib/wishlist-store.ts is deleted, and the button and the wishlist page each keep their own list. | 1 | 28 of 85 (22 tests, 2 whole files) | selected |
| faq-answer-hidden | CSS module | The FAQ’s CSS module hides open answers. | 1 | 6 of 85 (6 tests, 0 whole files) | selected |
| faq-shipping-answer | server data | The FAQ’s shipping answer says $150. | 1 | all 85: everything (server-code) | selected |
| free-shipping-at-150 | utility | Free shipping starts at $150 instead of $100. The only free-shipping test uses a $189 cart, so no test can catch it. | 0 | 13 of 85 (9 tests, 1 whole file) | undetectable: no test fails |
| free-shipping-at-200 | utility | Free shipping starts at $200 instead of $100, so a $189 cart pays $8.50 shipping. | 1 | 13 of 85 (9 tests, 1 whole file) | selected |
| gift-card-route-balance | API route | The gift card route reports balances in cents. | 1 | all 85: everything (server-code) | selected |
| header-cart-link | shared component (server) | The header’s cart link goes to /basket, which doesn’t exist. | 3 | all 85: everything (server-code) | selected |
| local-list-ignores-limit | utility | Saved lists stop enforcing their limit, so the compare tray takes a fourth product. | 1 | 33 of 85 (28 tests, 2 whole files) | selected |
| money-drops-cents | utility | Prices are shown without cents: $8.50 becomes $9. | 16 | all 85: everything (server-code) | selected |
| money-floors | utility | Prices round down to the dollar before showing cents: $8.50 becomes $8.00. | 4 | all 85: everything (server-code) | selected |
| nearest-store-farthest | utility | The store finder picks the farthest store instead of the nearest. | 1 | 4 of 85 (4 tests, 0 whole files) | selected |
| new-component-free-shipping-note | new file | A new cart-shipping.tsx shows shipping in the cart, and always says Free. | 1 | 12 of 85 (8 tests, 1 whole file) | selected |
| new-file-in-api-client | new file | A new src/lib/http.ts sends every API call as GET, so return requests stop working. | 1 | 10 of 85 (10 tests, 0 whole files) | selected |
| new-file-rounds-shipping | new file | A new src/lib/round.ts rounds shipping to the dollar, so $8.50 becomes $9.00. | 4 | 13 of 85 (9 tests, 1 whole file) | selected |
| newsletter-accepts-anything | shared component | The newsletter form thanks any input, email or not. | 1 | 19 of 85 (19 tests, 0 whole files) | selected |
| next-base-path | config | next.config.ts moves the whole app under /shop. | 0 | all 85: everything (map-build, build-config) | caught at server start |
| next-trailing-slash | config | next.config.ts turns on trailing slashes, so every URL gains a redirect. | 3 | all 85: everything (map-build, build-config) | selected |
| postcode-four-digits | utility | Checkout wants a 4-digit postcode. | 2 | 7 of 85 (7 tests, 0 whole files) | selected |
| renamed-money-rounds | renamed file | src/lib/money.ts becomes src/lib/currency.ts, and it shows one decimal place. | 16 | all 85: everything (server-code) | selected |
| renamed-search-box-one-result | renamed file | search-box.tsx becomes product-search.tsx, and it shows only the first result. | 2 | all 85: everything (server-code) | selected |
| returns-window-14-days | utility | Returns close after 14 days instead of 30. | 1 | 5 of 85 (5 tests, 0 whole files) | selected |
| search-any-word | utility | Search matches products with any word of the query instead of every word. | 1 | 7 of 85 (7 tests, 0 whole files) | selected |
| search-case-sensitive | utility | Search stops ignoring case in product names. | 1 | 7 of 85 (7 tests, 0 whole files) | selected |
| shipping-email-unchecked | utility | Checkout accepts any email address. | 1 | 7 of 85 (7 tests, 0 whole files) | selected |
| size-guide-wrong-line | utility | The size guide recommends the wrong line for the 3000 spinning reel. | 1 | 3 of 85 (3 tests, 0 whole files) | selected |
| stepper-goes-to-zero | shared component | The quantity stepper goes down to 0. | 1 | 25 of 85 (19 tests, 2 whole files) | selected |
| stepper-hidden | CSS module | The quantity stepper’s CSS module hides its buttons. | 2 | 25 of 85 (19 tests, 2 whole files) | selected |
| stepper-stops-at-five | shared component | The quantity stepper stops at 5 instead of 9. | 1 | 25 of 85 (19 tests, 2 whole files) | selected |
| wishlist-button-label | shared component | The wishlist button says "Save" after the product is saved. | 1 | 25 of 85 (19 tests, 2 whole files) | selected |
| wishlist-shares-compare-storage | utility | The wishlist is saved under the compare tray’s key, so the two lists mix. | 2 | 28 of 85 (22 tests, 2 whole files) | selected |
