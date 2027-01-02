# Independent checkout and cart bug hunt

Checked on 2 January 2027, starting from integrated main `b99c4c9`. Branch: `feature/post-final-bug-hunt`. This is a new adversarial follow-up, not a claim that passing the previous requirements audit proves an absence of defects.

## Confirmed defects

| Report | Reproduction and impact | Fix |
| --- | --- | --- |
| [SCRUM-133](../bug-reports/SCRUM-133-checkout-lifecycle.md) | Hold A's successful checkout response, sign out, sign in as B and fill B's cart, then release A's response. The baseline clears B's persisted cart and redirects to A's invoice URL (backend ownership still denies the invoice). | Bind async results/errors to the submitting screen lifecycle and key checkout by account ID. An unmounted screen cannot clear a newer cart or navigate. |
| [SCRUM-134](../bug-reports/SCRUM-134-cart-cache.md) | Restore a localStorage cart with a complete ID/quantity but object/missing/invalid price. The baseline crashes in BigInt; valid neighboring lines become unusable. | Validate cached product identity/name and positive bounded decimal prices. Ignore malformed lines and preserve valid entries. Server catalog prices remain authoritative. |
| [SCRUM-135](../bug-reports/SCRUM-135-checkout-replay.md) | Commit checkout, remove/reprice the product, recreate the application and replay its key. The baseline returns 409 instead of the committed receipt. | Replay all persisted customer/key orders before catalog quoting or mock authorization. Validate unchanged cart/token, preserve original amount/reference and current delivery state, and retain cancellation/mail semantics. |

The new tests were run against unchanged production code first. The account-switch assertion received an empty B cart; rendering a corrupted cached price threw `SyntaxError: Cannot convert [object Object] to a BigInt`; and the real PostgreSQL restart test received 409 instead of 201. Eight additional invalid-price cases were also rejected only after the fix. These are three distinct product defects, not eleven bug reports.

## Validation

Commands run from the appropriate backend/frontend directory using installed locked dependencies and the existing generated client. No schema changed.

```powershell
# frontend
npm.cmd test -- --maxWorkers=1
npm.cmd run build
npm.cmd run lint

# backend, isolated TEST_DATABASE_URL ending in _test
npm.cmd test
node --test --test-concurrency=1 test/checkoutRoute.test.js test/cancellation.integration.test.js test/invoiceEmailCheckout.test.js
node --test --test-timeout=120000 demo/checkoutRecovery.test.js
node --test --test-concurrency=1 --test-timeout=120000 demo/progress.test.js demo/cancellation.test.js demo/final-acceptance.test.js
```

| Check | Result |
| --- | --- |
| Focused frontend checkout/cart | 42/42 passed |
| Complete frontend suite | 268/268 across 40 files passed |
| Frontend production build | Passed |
| Frontend lint | Exit 0; 17 existing warnings, no new lint failures |
| Focused backend checkout/cancellation/SMTP retry | 19/19 passed |
| Complete backend suite | 362/362 passed, zero failures/skips; 372445.0194ms |
| New real-browser recovery scenario | Passed: a real committed payment response delayed across SPA sign-out/sign-in, B's cart intact, cached bad line discarded on reload, no page errors |
| Existing purchase/cancellation/final acceptance browser cases | 3/3 passed: real purchase/invoice/mail/reviews/last-unit race, cancellation/PDF/replay, and integrated final sales/returns/refund/report/boundaries |

The restart API test covers processing, in-transit and delivered orders, a removed/repriced catalog, exact saved receipts, conflicting cart/token and unchanged stock/order counts. Existing cancellation coverage retains its original PDF, terminal-state replay and exactly-once stock restoration checks. The new browser case uses the real API and database; only receipt delivery is delayed by the browser harness.

These checks execute the reviewed working-tree changes on base `b99c4c9`; the delivery commit records that same runtime source. The existing progress scenario logs its base HEAD, not an assertion that the uncommitted fixes were already on main. Only report/document formatting was changed after validation.

Initial harness revisions exposed test-order interference with older global count assertions and a response timeout caused by full navigation discarding the pending JavaScript context. The regression was appended without weakening the old assertions, and the browser scenario now follows real SPA links. These harness corrections are not additional product bugs or successful runs.

## Data safety and delivery

- Only random schemas inside `cs308_test` are created/removed. No development users, products or orders are edited or reset.
- Mail is disabled/injected or loopback SMTP only. No real payment, recipient, password, cookie or field key is included in the change.
- Navigating away does not cancel an already submitted server transaction. The original buyer's committed order stays in order history; the obsolete screen's callbacks are ignored.
- Browser storage is a display cache. Discarding a malformed entry grants no authority over the charged price or stock.
- Reports SCRUM-133 through SCRUM-135 remain In Progress until reviewed delivery and integrated acceptance. No automatic merge is authorized by this follow-up.
- This is a bounded checkout/cart audit. It establishes the covered cases, not a guarantee that the entire project contains no other defects.
