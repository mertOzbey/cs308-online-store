# FINAL-06-01: support widget browser test signs in with an ambiguous password label

- **Found:** 29 December 2026 during the FINAL-06 baseline on `main` `e0380cd`.
- **Area:** Course Project 13 (live support), `backend/demo/supportWidget.test.js`.
- **Kind:** test defect (product behaviour was correct).

## Reproduce

1. On `e0380cd`, with a disposable `*_test` database, local SMTP and Chrome, run
   `npm --prefix backend run demo:regression` (or `node --test demo/supportWidget.test.js` after
   `npm --prefix frontend run build`).

## Expected

The guest signs in during the widget scenario and the test continues.

## Actual

`locator.fill: strict mode violation: getByLabel('Password') resolved to 2 elements`: the password
input and the "Show password" toggle button. The scenario stops before any support assertion;
demo regression reported 14/15.

## Cause and fix

The sign-in page gained a "Show password" toggle whose accessible name also contains "Password".
Every other browser test already matches the label exactly. The widget test now uses
`getByLabel('Password', { exact: true })`.

## Regression check

`node --test demo/supportWidget.test.js` passes; the full `demo:regression` run is recorded in
`docs/final/06.md`.
