# Historical fixed-defect reports

Recorded and reverified on 9 December 2026 against main 67829d8e58aa3d0a12aa63000d3c52945c66f973. These are five distinct historical defects with existing fixes, not five newly discovered defects or new fixes. Jira creation and Done dates are today; original fix dates remain those in Git. Exact original discovery times are not asserted.

Jira has no Bug issue type. The records use Task with bug-report, historical-fixed and progress-demo labels, assigned to the actual fix owners in Sprint 4. Existing delivery cards are referenced rather than represented as fresh implementation work.

| Report | Defect | Fix date | Existing fix |
| --- | --- | --- | --- |
| [SCRUM-118](SCRUM-118-staff-checkout-role-bypass.md) | staff sessions could place customer checkout orders | 2026-12-07 | [3418410](https://github.com/mertOzbey/cs308-online-store/commit/34184103a5728e8139022041a52d0ec9fc8a1051) |
| [SCRUM-119](SCRUM-119-smtp-dependent-backend-tests.md) | local SMTP configuration broke unrelated backend tests | 2026-12-07 | [5caf7f1](https://github.com/mertOzbey/cs308-online-store/commit/5caf7f1511560b5cac3bf9eac82a71133dca71d4) |
| [SCRUM-120](SCRUM-120-turkish-invoice-output.md) | invoice PDF and email labels remained Turkish in the English store | 2026-12-03 | [b1109f5](https://github.com/mertOzbey/cs308-online-store/commit/b1109f5925c0434c8c4292780d8e8fb33e2c9fd6) |
| [SCRUM-121](SCRUM-121-duplicate-product-search.md) | product listing displayed two independent search boxes | 2026-12-06 | [f522c82](https://github.com/mertOzbey/cs308-online-store/commit/f522c8240ad6097a2386beb937f479f9c4a2ccde) |
| [SCRUM-122](SCRUM-122-stale-existing-catalog-metadata.md) | rerunning the catalog seed did not upgrade existing product metadata | 2026-12-08 | [43c4089](https://github.com/mertOzbey/cs308-online-store/commit/43c4089ff486a46b1468bc6cedc9f6d6e80aff0e) |

## Reverification

Four backend before/after comparisons passed: staff checkout 201 -> 403; legacy SMTP-dependent construction throws while the isolated test factory succeeds; Turkish PDF labels -> English labels; insert-only seed leaves stale metadata while explicit sync updates it once. Disposable historical order ID: 1. A second sync changed zero fields.

Two jsdom cases passed: historical /products searchbox count 2; fixed count 1. Existing frontend App.test.jsx passed 5/5. Relevant existing backend regression files passed 17/17. No real email or development-database changes occurred.

Historical sources were loaded using Git into compatible current dependencies, not by rebuilding every historical release. The catalog seed is intentionally still insert-only; operators must explicitly apply the separate upgrade command. The metadata report does not claim unresearched fields are complete.

## Reproduce

Install locked dependencies, generate Prisma and configure a dedicated TEST_DATABASE_URL ending in _test as documented in backend/README.md. Git history must contain the linked fix parents. The manual scripts are outside ordinary test discovery.

```powershell
# From backend
node --test scripts/verify-historical-bugs.mjs
node --test --test-concurrency=1 test/smtpIsolation.test.js test/checkoutRoute.test.js test/invoicePdf.test.js test/invoiceEmailService.test.js test/catalogMetadataSync.test.js

# From frontend
node scripts/verify-historical-search.mjs
npm.cmd test -- src/App.test.jsx
```

Backend verification creates and drops only its random test schema. Both manual scripts create uniquely named historical source files and remove them afterwards. Never use a development database for these checks.

## Course evidence interpretation

Five concrete reports now exist and document independently reverified historical behavior. One is a test-infrastructure defect; the other four concern authorization, presentation, usability and catalog upgrades. These reports were written retrospectively today. They do not demonstrate that five reports were logged at the time each defect was first found. Course staff determine grading eligibility, including timing and quality; do not backdate or describe these as contemporaneous reports.

No new defect remains open for these five fixed behaviors. Requirement-9 research gaps and demo acceptance gates remain separate, as documented in backend/demo/rehearsal.md.
