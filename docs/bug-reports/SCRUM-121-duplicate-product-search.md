# SCRUM-121 - Historical defect: product listing displayed two independent search boxes

Jira: https://cs308-team-9.atlassian.net/browse/SCRUM-121

## Historical status and provenance

Reported and reverified on 2026-12-09. This is a retrospective record of an already-fixed defect, not a new discovery, new implementation or a backdated ticket. Fix date: 2026-12-06, from Git history. Exact original discovery time is not established.

## Component and impact

Navbar and product-list search. Customers saw a navbar search and a separate listing filter simultaneously; the navbar input could appear inconsistent with the active listing query.

## Affected source

[Historical source revision](https://github.com/mertOzbey/cs308-online-store/tree/fa5f9e8a97f4999f2bdf9b53ab40eeb6ae59d59a)

## Steps to reproduce

1. Open /products using the Navbar component from the affected revision and the real current ProductListPage in a MemoryRouter.
2. Count inputs with searchbox semantics; both navbar and listing search render.
3. Repeat with current Navbar.
4. Run the existing App search-to-cart regression to check navigation and query preservation.

## Expected behavior

The product listing has one clearly labelled search field reflecting its URL query; navbar search remains available on other routes.

## Actual historical behavior

The historical component renders two search boxes on /products. The fixed component renders one.

## Root cause

Navbar always rendered its search form even when ProductListPage already owned the search/filter UI.

## Fix

f522c82 detects /products with useMatch and hides the redundant navbar form on that route; App.test.jsx checks the single field and search availability after moving to the cart.

[Fix commit](https://github.com/mertOzbey/cs308-online-store/commit/f522c8240ad6097a2386beb937f479f9c4a2ccde)

## Verification

2026-12-09 jsdom comparison passed 2/2 cases: historical searchbox count=2, fixed count=1. Existing frontend src/App.test.jsx passed 5/5.

Verification base: 67829d8e58aa3d0a12aa63000d3c52945c66f973. Backend comparisons use only a disposable *_test database schema and disabled/local synthetic mail settings; no personal data or real mail is used.

## Scope and limitations

Product usability defect. The historical Navbar was composed with the compatible current listing component; no full historical production build is claimed.

Related delivery cards (not duplicate defect reports): SCRUM-80. Report was checked against existing Jira issues before creation. This project has no Bug issue type, so this record uses Task plus bug-report/historical-fixed labels. Teaching staff determine acceptance of retrospectively documented reports.
