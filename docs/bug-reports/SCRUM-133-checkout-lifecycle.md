# Checkout: late payment receipt clears another customer's cart

Jira: [SCRUM-133](https://cs308-team-9.atlassian.net/browse/SCRUM-133)

## Environment
Found on main b99c4c9 on 2 January 2027. React/Vite checkout; synthetic users, isolated cs308_test and loopback SMTP only.

## Steps to reproduce
1. Sign in as customer A with an item in the cart.
2. Submit an approved mock checkout, holding the response in transit.
3. Sign out and sign in as customer B. Put a different product in B's cart and open checkout.
4. Release A's old successful response.

## Expected
B's cart and current route are unchanged. A's committed order remains in A's history.

## Actual
The unmounted checkout calls its old onSuccess closure, clearing the currently active account cart and redirecting to A's invoice route. Ownership remains enforced by the backend, but B loses the saved cart.

## Cause and fix
CheckoutPage's async callback has no lifecycle guard. Bind each submit to its screen lifecycle, ignore results/errors after unmount, and key checkout by account ID.

## Regression evidence
CheckoutLifecycle.test.jsx failed on the unmodified baseline: expected B's saved cart, received []. Focused frontend suite now passes 42/42. The real-browser delayed-response/real-order test also passes without page errors. Existing payment completion and retry behavior are retained.

## Delivery
Branch feature/post-final-bug-hunt. Keep In Progress until publication/review and integrated acceptance. No schema migration or development data mutation. Related delivery SCRUM-91/125; distinct from support-context bug SCRUM-128.


## Final branch validation

Full frontend 268/268, backend 362/362, production build and lint (exit 0, 17 existing warnings) pass. The new real-browser recovery scenario and three existing purchase/cancellation/final-acceptance browser scenarios pass. Full commands, baseline failures, harness corrections and delivery limits are recorded in [09-post-final-bug-hunt.md](../final/09-post-final-bug-hunt.md). Publication/review and integrated-main acceptance remain pending.
