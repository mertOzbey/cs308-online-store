# Checkout: committed orders cannot replay after restart and catalog removal

Jira: [SCRUM-135](https://cs308-team-9.atlassian.net/browse/SCRUM-135)

## Environment
Found on main b99c4c9 on 2 January 2027. Express/Prisma/PostgreSQL, isolated cs308_test; disabled/injected mail only.

## Steps to reproduce
1. Buy a product successfully with an idempotency key and preserve the receipt.
2. Remove that product from the listing or change its price.
3. Recreate the Express application to model restart or a different server process.
4. Repeat the original authenticated checkout with the same key, items and mock token.

## Expected
Return HTTP 201 with the persisted order, purchase-time total, payment reference and current delivery status, without a new bank authorization/order/stock movement.

## Actual
Baseline returns 409 instead of the saved receipt when the product is removed. Only cancelled orders have an early persisted replay path; other statuses re-quote the current catalog before recognizing the committed order.

## Cause and fix
Look up every persisted customer/key order before catalog quoting and mock authorization. Validate the same item quantities/payment token, preserve purchase snapshot/current status and existing cancellation email behavior. Invoice delivery uses its existing idempotent service.

## Regression evidence
Real-DB baseline test reproduced 409 != 201. Fixed tests cover processing, in-transit and delivered across application restarts, removed/currently repriced catalog, conflicting cart/token and unchanged order/stock counts. Related checkout/cancellation/SMTP retry checks pass 19/19. The complete backend suite passes 362/362.

## Delivery
Branch feature/post-final-bug-hunt. Keep In Progress until publication/review/integrated acceptance. No migration or development data mutation; this is distinct from earlier cancellation replay coverage.


## Final branch validation

Full frontend 268/268, backend 362/362, production build and lint (exit 0, 17 existing warnings) pass. The new real-browser recovery scenario and three existing purchase/cancellation/final-acceptance browser scenarios pass. Full commands, baseline failures, harness corrections and delivery limits are recorded in [09-post-final-bug-hunt.md](../final/09-post-final-bug-hunt.md). Publication/review and integrated-main acceptance remain pending.
