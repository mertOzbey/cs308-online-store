# SCRUM-120 - Historical defect: invoice PDF and email labels remained Turkish in the English store

Jira: https://cs308-team-9.atlassian.net/browse/SCRUM-120

## Historical status and provenance

Reported and reverified on 2026-12-09. This is a retrospective record of an already-fixed defect, not a new discovery, new implementation or a backdated ticket. Fix date: 2026-12-03, from Git history. Exact original discovery time is not established.

## Component and impact

Invoice PDF and email presentation. The English storefront produced Turkish PDF headings, dates and delivery-email labels, contrary to the agreed English invoice behavior.

## Affected source

[Historical source revision](https://github.com/mertOzbey/cs308-online-store/tree/b1dccc11914f3c9841497e4ebdfb3785ed90982e)

## Steps to reproduce

1. Generate an invoice from a synthetic persisted-order snapshot using invoicePdf.js from the affected revision.
2. Extract text from the generated PDF and inspect invoice headings, totals and date formatting.
3. Inspect the affected invoiceEmailService.js subject/body literals.
4. Generate the same PDF using current main and compare labels.

## Expected behavior

System-generated PDF headings, dates, continuation/page labels and invoice email text are English; customer names and product text retain their original Unicode.

## Actual historical behavior

The historical PDF contains FATURA NO and GENEL TOPLAM and uses tr-TR dates. The mail service used Turkish subject/body literals.

## Root cause

Turkish presentation strings and locale were embedded in the PDF/email templates.

## Fix

b1109f5 replaces the system labels and email text with English, switches date formatting to en-GB and adds PDF/email regression assertions.

[Fix commit](https://github.com/mertOzbey/cs308-online-store/commit/b1109f5925c0434c8c4292780d8e8fb33e2c9fd6)

## Verification

2026-12-09 generated-PDF comparison confirmed Turkish historical labels and English INVOICE NUMBER / GRAND TOTAL labels after the fix. test/invoicePdf.test.js and test/invoiceEmailService.test.js passed, including multiple-page headings.

Verification base: 67829d8e58aa3d0a12aa63000d3c52945c66f973. Backend comparisons use only a disposable *_test database schema and disabled/local synthetic mail settings; no personal data or real mail is used.

## Scope and limitations

Product presentation defect against the project's accepted English-language behavior. The course PDF itself does not mandate English. Before/after PDF verification used compatible current dependencies.

Related delivery cards (not duplicate defect reports): SCRUM-93, SCRUM-96, SCRUM-99. Report was checked against existing Jira issues before creation. This project has no Bug issue type, so this record uses Task plus bug-report/historical-fixed labels. Teaching staff determine acceptance of retrospectively documented reports.
