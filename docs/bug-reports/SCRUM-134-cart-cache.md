# Cart storage: malformed cached prices crash checkout

Jira: [SCRUM-134](https://cs308-team-9.atlassian.net/browse/SCRUM-134)

## Environment
Found on main b99c4c9 on 2 January 2027. Guest and account localStorage cart restoration.

## Steps to reproduce
1. In disposable browser storage, save a cart line with a valid numeric product ID and positive quantity but a missing/object/non-decimal price.
2. Keep another complete valid line in that cart.
3. Open checkout or reload while signed in.

## Expected
Invalid cached lines are ignored; valid lines remain usable, and checkout renders.

## Actual
The loader only validates ID and quantity. Checkout sends the malformed price to BigInt and throws SyntaxError: Cannot convert [object Object] to a BigInt. Some malformed numeric strings instead produce incorrect displayed totals. Backend pricing remains authoritative.

## Cause and fix
Validate cached product ID/name and a positive bounded decimal price before restoring a line. Accept existing API decimal strings and compatible numeric prices; reject objects, null/missing, exponent notation, negative/free and excessive decimal values.

## Regression evidence
The actual CheckoutPage render test fails on baseline with the BigInt exception. Eight guest/account malformed-price cases also fail before the fix; all pass after it. The real-browser reload check also passes without page errors. One old hook fixture was corrected to include the real catalog's required price field.

## Delivery
Branch feature/post-final-bug-hunt; keep In Progress until published/reviewed. No migration or database reset. Invalid cached lines are dropped; valid entries survive.


## Final branch validation

Full frontend 268/268, backend 362/362, production build and lint (exit 0, 17 existing warnings) pass. The new real-browser recovery scenario and three existing purchase/cancellation/final-acceptance browser scenarios pass. Full commands, baseline failures, harness corrections and delivery limits are recorded in [09-post-final-bug-hunt.md](../final/09-post-final-bug-hunt.md). Publication/review and integrated-main acceptance remain pending.
