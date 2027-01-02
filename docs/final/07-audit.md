# Final requirement audit and support-desk fixes

Audited on 1 January 2027 against main `3e8a3bc`, after PRs 59 through 64 were merged. The source of requirements is Course Project.pdf, pages 1 through 3. Development evidence thresholds are on page 7. Fix branch `feature/final-support-audit-fixes`.

## Acceptance boundary

The original 361 backend and 249 frontend tests pass on the audited main, but an independent real-browser test reproduces missing agent controls, failed attachment downloads and stale customer context. Two further component regressions reproduce same-row selection clearing the chat and authorization loss leaving private data visible. The five initial component cases fail on the baseline. After isolating the download/controller collision, the other four fail independently.

This branch fixes those five defects, adds nine focused frontend regressions and three real-browser scenarios. The final validation was completed on 2 January. Final release acceptance requires coordinator review and merge. No development database was reset or converted, and no real email was sent.

## Requirements 1 through 18

| Number | Required behavior | Evidence and outcome |
| --- | --- | --- |
| 1 | Categories and product selection into a cart | Catalog/cart routes and pages, final-acceptance and progress demos. Implemented and covered. |
| 2 | A chosen store theme | Beauty/personal-care catalog, 14 categories and 140 products. Implemented. |
| 3 | Visible stock, purchase decrement and processing/in-transit/delivered history | approvedOrder, deliveryService and order history. Real stock/checkout races and delivery tests pass. |
| 4 | Guest cart survives login, payment shows invoice and emails its PDF | Cart/checkout, invoice PDF and local-SMTP browser scenarios. Implemented and covered. |
| 5 | Delivered purchases only, immediate ratings and moderated comments | Review eligibility, rating and moderation routes and browser acceptance. Implemented and covered. |
| 6 | Attractive, usable, professional interface | Responsive tests and real page flows. Agent controls/selection fixed here. Visual quality remains a human assessment. |
| 7 | Name/description search, price/popularity sorting, visible sold-out items blocked from cart | Product query/sort and storefront tests. Implemented and covered. |
| 8 | Website purchasing and managerial interfaces | Customer, product-manager, sales-manager and support screens. Support actions/downloads fixed here. |
| 9 | All nine specified product properties | Model, detail screen and final-catalog browser test across all 140 products. Fields exist. 137 warranty and 133 distributor values explicitly use the documented academic DEMO policy. |
| 10 | Customer, product manager, sales manager and support agent roles | Session-based authorization, staff CLI, role guards and refusal matrix. Implemented and covered. |
| 11 | Pricing, selected-product discounts, favorite-owner notification, date-filtered invoices/print/PDF and profit chart | Pricing/campaign/outbox/invoice/report services and integrated sales browser flows. Implemented and covered. Cost is 50% of the purchase-time unit price. |
| 12 | Product/category removal/addition, stock, delivery fields/status/invoices and comment decisions | Catalog admin, delivery service/page and moderation tests. Delivered state is represented by the order/delivery status. Implemented and covered. |
| 13 | Guest/customer support on storefront pages, real-time text/files, queue/claim and customer context | Support API, widget and agent desk. Original API/widget coverage passed while five desk defects remained. Those defects are fixed and covered here through real UI actions. |
| 14 | Customer search/reviews/favorites/orders/cancellation/returns and profile | Owner routes/pages, cancellation only in processing and refunds only from delivered orders. Implemented and covered. |
| 15 | Card entry for a mock purchase | Checkout form and synthetic bank adapter. Only synthetic cards are supported. Real PAN/CVV are not stored. Implemented and covered. |
| 16 | Selective returns within 30 days, review/receipt, paid-price refund, restock and notification | Exact millisecond boundary tests, refund transactions and browser acceptance. Implemented and covered. |
| 17 | Defensive input handling, role separation and protected sensitive storage | Argon2id, hashed session tokens, authenticated private-field encryption, raw-storage checks and genuine migration upgrade. This branch also clears rendered private agent data when authorization ends. |
| 18 | Concurrent users and consistent behavior | Last-unit, price/stock edit, cancellation/shipment, refund, support-claim and retry tests. Agent lifecycle and selection defects are fixed here. These tests do not establish a production capacity limit. |

## Genuine Prisma migration verification

The original FINAL-06 migration-engine blocker is resolved in this audit environment using the real Prisma 7.10.1 engine, not a stand-in.

- Client generation and schema validation pass.
- All 20 migrations deploy to a new schema in `cs308_test`. A second deploy reports no pending migrations.
- An independent isolated schema is built by the real CLI from the 17 migrations at `4c2d468`. It is populated with that revision's 140 catalog products and a synthetic legacy account/order.
- The current three migrations upgrade that schema to 20. A repeated deploy is a no-op.
- Offline dry-run/apply/verify and the repeated dry-run pass with zero pending conversions. Product IDs, names, prices and stock remain unchanged. Raw account storage contains none of the synthetic personal markers. The legacy account signs in and reads its preserved order through the real API.

This rehearses an old-schema test fixture. It does not claim that a live development database has been converted. Keep existing field keys and follow the offline procedure in [01.md](01.md) before using old private data.

## Bug reports

| Jira | Defect | Regression |
| --- | --- | --- |
| [SCRUM-126](https://cs308-team-9.atlassian.net/browse/SCRUM-126) | Agent close/back controls never render | Real hook controls/closure tests and browser desk journey |
| [SCRUM-127](https://cs308-team-9.atlassian.net/browse/SCRUM-127) | Attachment download handler overwrites its request-controller slot | Download request, exact browser bytes and cancellation on navigation |
| [SCRUM-128](https://cs308-team-9.atlassian.net/browse/SCRUM-128) | Customer context is stale and retry does not reload it | Conversation-event refresh, direct retry and real storefront cart change |
| [SCRUM-129](https://cs308-team-9.atlassian.net/browse/SCRUM-129) | Clicking the selected assigned row blanks the chat | Re-select the same loaded row in component and browser tests |
| [SCRUM-130](https://cs308-team-9.atlassian.net/browse/SCRUM-130) | Authorization loss leaves private rendered context/history | Conversation/queue authorization loss and real database role revocation |

Each report has reproduction, expected/actual behavior, cause, fix and regression evidence in `docs/bug-reports/SCRUM-126-support-agent.md` through `SCRUM-130-support-agent.md`. Jira has no Bug issue type, so reports use Task with the `bug-report` label. Their status must not be presented as merged before the fix PR is reviewed.

## Development evidence

The follow-up evidence count in [08-development-evidence.md](08-development-evidence.md) uses a conservative 12 December cutoff. A rehearsal is not treated as the official demo date. Commit and unit-test thresholds are satisfied under that narrower window.

- Non-merge main-branch counts since 12 December are Mert 6, Damla 6, Bedirhan 19, Berre 5, Ilgin 18 and Huseyin 17, excluding three Codex-authored commits. This fix branch is additional. Every named member clears five under this baseline.
- The original unit-test evidence already exceeds 25 new team cases. This branch adds nine meaningful frontend cases, plus three browser cases. Backend/DB integration tests are distinguished from the frontend unit/component count.
- Five independently reproduced new product bug reports were created on 1 January as SCRUM-126 through SCRUM-130. The earlier FINAL-06-01 report remains historical and is not needed to reach five.
- Ten existing unsprinted final-scope items were assigned to Sprint 5 without changing assignees or declaring them complete. The five product bug reports and two completed native-migration verification deliverables (SCRUM-131 clean install, SCRUM-132 populated legacy upgrade) are recorded separately. There are 32 distinct final-scope sprint items, or 30 even when excluding the two retrospective 11 December records. Sprint 5 has 28; Sprint 4 retains SCRUM-54, 123, 124 and 125. The PDF asks for 30 per demo, not 30 in one sprint. No duplicate tasks or fabricated development commits were created.
- Meeting attendance, the official demo date, visual grading and each member's ability to explain their implementation require human confirmation. Git/Jira counts alone do not establish those criteria.

## Run results

| Check | Result |
| --- | --- |
| Audited main backend `npm test` | 361/361 passed on `3e8a3bc`; this branch changes no backend runtime or backend unit files |
| Audited main frontend | 249/249 and build passed |
| Initial focused agent regressions | 5/5 fail; after the independent download fix, 4/5 still fail |
| Fixed focused agent regressions | 9/9 pass |
| Fixed agent real-browser scenarios | 2/2 pass, including exact downloaded bytes and real role revocation |
| Full branch frontend/build/lint | 258/258 across 39 files; production build passes; lint exits 0 with 17 existing warnings |
| Original branch demo regression inventory | All 19 scenarios passed across the recorded initial, resumed and support-recheck runs on runtime `2eaa56b`; not a single uninterrupted full-command pass |
| Additional responsive/local-timing browser case | 1/1 passed: five identities, 60 route views at 375/768/1440px, no document overflow, page errors or API 5xx |

### Browser run provenance and limits

The first full demo run passed cancellation, catalog-metadata, customer-profile, discounts, favorites, final-acceptance and final-catalog before the workstation disconnected. The resumed run passed first-half-acceptance, order-history, productImages, progress, refund, returns and sales-invoices. Its support core and role-revocation checks failed during an environment interruption and are not reported as passing from that run. The unchanged support runtime was then independently rerun with all four support files: five cases passed, zero failed (188454.8405ms).

```powershell
# From backend, with isolated TEST_DATABASE_URL and local field keys
node --test --test-concurrency=1 --test-timeout=120000 demo/support.test.js demo/supportAgent.test.js demo/supportData.test.js demo/supportWidget.test.js
node --test --test-timeout=180000 demo/finalResponsive.test.js
```

The additional responsive case takes 60003.646ms including fixture setup. Its measured interaction loop took 14307ms and completed 194 API requests: local p50 8.71ms, p95 35.84ms, zero API 5xx, zero uncaught page errors. These figures describe this isolated local correctness workload, not a production capacity or latency guarantee. Other browser cases verify actual loaded data and actions; this case checks route layout across three widths.

The initial responsive harness incorrectly fetched GET `/` from the combined demo server, where the API deliberately returns its health JSON. It timed out looking for a storefront heading. The test now follows the actual navbar home link from `/products` and checks the resulting URL. This was a harness assumption, not an additional product defect.

Jira reconciliation also verified previously merged account/cart, checkout/orders and sales/refund feature groups (SCRUM-11, 17, 36), plus the real order-history browser delivery SCRUM-116. Those completed records were moved to Done with evidence comments. Support-related release gates remain open until this branch is integrated.

All database checks use independent schemas in `cs308_test`. Mail is injected or loopback only. Temporary local keys and environment files are ignored and must not be committed.
