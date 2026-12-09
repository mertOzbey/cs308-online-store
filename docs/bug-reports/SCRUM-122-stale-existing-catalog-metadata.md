# SCRUM-122 - Historical defect: rerunning the catalog seed did not upgrade existing product metadata

Jira: https://cs308-team-9.atlassian.net/browse/SCRUM-122

## Historical status and provenance

Reported and reverified on 2026-12-09. This is a retrospective record of an already-fixed defect, not a new discovery, new implementation or a backdated ticket. Fix date: 2026-12-08, from Git history. Exact original discovery time is not established.

## Component and impact

Catalog upgrade workflow. Existing installations retained placeholder warranty/distributor information after pulling researched catalog updates and rerunning the seed, while fresh installations obtained the committed values.

## Affected source

[Historical source revision](https://github.com/mertOzbey/cs308-online-store/tree/417401295282b4613f55bf8cd3489f54088ce202)

## Steps to reproduce

1. Create an isolated test schema and seed the catalog.
2. Simulate an older installation by setting a researched product's warrantyStatus to Not specified; retain its identity, price and stock.
3. Rerun seed-store-catalog.js and inspect the existing product.
4. Run sync-catalog-metadata.js --apply, inspect the product and repeat --apply.

## Expected behavior

An existing store has an explicit, safe way to receive verified metadata upgrades without changing identity, inventory, prices or historical purchases.

## Actual historical behavior

The seed rerun leaves Not specified unchanged because createMany uses skipDuplicates. This behavior can be reproduced in the current seed too; the seed is not an updater.

## Root cause

The old setup workflow supplied an insert-only seed but no verified-metadata upgrade command for existing serial numbers.

## Fix

b8ea55e updates the fresh catalog; 2c88604/376e5bc/43c4089 add research validation, dry-run/conflict reporting and a guarded atomic --apply command. The seed remains insert-only intentionally; the corrected upgrade workflow explicitly calls the sync command.

[Fix commit](https://github.com/mertOzbey/cs308-online-store/commit/43c4089ff486a46b1468bc6cedc9f6d6e80aff0e)

## Verification

2026-12-09 disposable-schema comparison: seed rerun retained Not specified; sync applied the one simulated stale warranty, preserving ID/price/stock/sales; second apply changed 0 fields. test/catalogMetadataSync.test.js passed fresh/existing, conflicts, missing serial, rollback and detail API checks.

Verification base: 67829d8e58aa3d0a12aa63000d3c52945c66f973. Backend comparisons use only a disposable *_test database schema and disabled/local synthetic mail settings; no personal data or real mail is used.

## Scope and limitations

Existing-store upgrade defect; operators must invoke --apply for the chosen store. This does not resolve the 137 unresearched warranty fields or 133 distributor fields, and no live development-store update was performed.

Related delivery cards (not duplicate defect reports): SCRUM-115. Report was checked against existing Jira issues before creation. This project has no Bug issue type, so this record uses Task plus bug-report/historical-fixed labels. Teaching staff determine acceptance of retrospectively documented reports.
