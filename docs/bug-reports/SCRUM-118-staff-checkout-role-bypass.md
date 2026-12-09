# SCRUM-118 - Historical defect: staff sessions could place customer checkout orders

Jira: https://cs308-team-9.atlassian.net/browse/SCRUM-118

## Historical status and provenance

Reported and reverified on 2026-12-09. This is a retrospective record of an already-fixed defect, not a new discovery, new implementation or a backdated ticket. Fix date: 2026-12-07, from Git history. Exact original discovery time is not established.

## Component and impact

Checkout authorization. PRODUCT_MANAGER, SALES_MANAGER and SUPPORT_AGENT sessions could invoke a customer-only purchase operation.

## Affected source

[Historical source revision](https://github.com/mertOzbey/cs308-online-store/tree/5caf7f1511560b5cac3bf9eac82a71133dca71d4)

## Steps to reproduce

1. Use an isolated test database and create a product with stock plus a PRODUCT_MANAGER session.
2. Mount the checkout router from the affected revision with a disabled invoice mailer.
3. POST /api/checkout with that valid staff session, a new idempotencyKey, mock_approve and an available product.
4. Compare the same request against the fixed router.

## Expected behavior

Reject staff with HTTP 403 before payment, order creation or inventory changes; retain customer approval and guest 401 behavior.

## Actual historical behavior

The historical router checked authentication but not role. The comparison created disposable order 1 for a manager and returned HTTP 201.

## Root cause

POST /api/checkout used requireAuth without requireRoles('CUSTOMER').

## Fix

The fix adds requireRoles('CUSTOMER') after authentication and a real API regression covering all three staff roles.

[Fix commit](https://github.com/mertOzbey/cs308-online-store/commit/34184103a5728e8139022041a52d0ec9fc8a1051)

## Verification

2026-12-09 historical module comparison: before=201, after=403. Current test/checkoutRoute.test.js passes and verifies guests=401, three staff roles=403, customer=201 with unchanged staff-attempt stock/order counts.

Verification base: 67829d8e58aa3d0a12aa63000d3c52945c66f973. Backend comparisons use only a disposable *_test database schema and disabled/local synthetic mail settings; no personal data or real mail is used.

## Scope and limitations

Product/security defect. The historical router was executed with current compatible dependencies, not a complete historical release.

Related delivery cards (not duplicate defect reports): SCRUM-112. Report was checked against existing Jira issues before creation. This project has no Bug issue type, so this record uses Task plus bug-report/historical-fixed labels. Teaching staff determine acceptance of retrospectively documented reports.
