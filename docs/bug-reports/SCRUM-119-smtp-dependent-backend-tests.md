# SCRUM-119 - Historical defect: local SMTP configuration broke unrelated backend tests

Jira: https://cs308-team-9.atlassian.net/browse/SCRUM-119

## Historical status and provenance

Reported and reverified on 2026-12-09. This is a retrospective record of an already-fixed defect, not a new discovery, new implementation or a backdated ticket. Fix date: 2026-12-07, from Git history. Exact original discovery time is not established.

## Component and impact

Backend test isolation. Unrelated catalog/API tests failed depending on a developer's SMTP environment; ordinary test app construction could select the configured mail service.

## Affected source

[Historical source revision](https://github.com/mertOzbey/cs308-online-store/tree/f58b632838efc12fa63ae4765ec8d1f80f99a8d7)

## Steps to reproduce

1. Use the old products test call site, which builds createApp(fakePrisma) without a mail-service override.
2. Set synthetic SMTP_MODE=test, SMTP_HOST=127.0.0.1, SMTP_PORT=1025 and SMTP_FROM=shop@example.test. No real credential or mail server is needed.
3. Construct the app with fake Prisma lacking invoiceEmailDelivery; repeat with SMTP_MODE=broken.
4. Compare against createTestApp(fakePrisma).

## Expected behavior

Ordinary tests construct the real API independently of developer SMTP settings and cannot send real mail. Production configuration validation must remain strict.

## Actual historical behavior

The direct createApp call throws 'Invoice email requires a delivery store and mail transport.' with the valid synthetic config and throws SMTP configuration validation errors with the broken config.

## Root cause

Tests called the production app factory without injecting a non-sending mail service; createApp therefore consumed process.env SMTP settings.

## Fix

Commits c4d91d0, e40d01b, 24506b9 and 2fb9e27 introduce/inject the disabled test mailer; 5caf7f1 adds isolation regressions. Production fail-fast behavior is deliberately retained.

[Fix commit](https://github.com/mertOzbey/cs308-online-store/commit/5caf7f1511560b5cac3bf9eac82a71133dca71d4)

## Verification

2026-12-09 comparison reproduced both legacy construction errors and verified createTestApp succeeds for both environments, with zero sends attempted. test/smtpIsolation.test.js passed.

Verification base: 67829d8e58aa3d0a12aa63000d3c52945c66f973. Backend comparisons use only a disposable *_test database schema and disabled/local synthetic mail settings; no personal data or real mail is used.

## Scope and limitations

Test-infrastructure defect, not a customer-visible outage. No actual Gmail delivery was attempted during verification.

Related delivery cards (not duplicate defect reports): SCRUM-112. Report was checked against existing Jira issues before creation. This project has no Bug issue type, so this record uses Task plus bug-report/historical-fixed labels. Teaching staff determine acceptance of retrospectively documented reports.
