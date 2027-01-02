# SCRUM-130 - Support authorization loss leaves private customer data in the agent view

## Environment

Found 1 January 2027 on main 3e8a3bc. Isolated cs308_test, local SMTP. Course requirements 13, 17, 18.

## Reproduce

Open a registered customer's claimed chat, then revoke the agent's role or session and deliver the authorization-ended event.

## Expected

Private context/messages/drafts clear, transfers stop and sending is disabled.

## Actual and cause

dispose aborts streams and clears internal maps but never clears React chat state. Private customer data remains visible and the interface appears usable. Reproduced after isolating the independent download-controller defect.

## Fix and regression

Clear private rendered state on conversation and queue authorization loss. Abort requests and timers, clear assignment/seen caches and disable the composer.

## Validation status

The five original cases fail on the baseline. After fixing only the download/controller collision, the other four still fail independently. All nine focused frontend regressions now pass. Real Chrome independently reproduces bugs 01-03. Branch validation is complete: frontend 258/258, build, and the stable five-case support browser recheck pass, including exact attachment bytes and real role revocation. The full browser inventory passed across recorded resumed runs; see the audit for interruption details. Push, PR review and main integration remain pending on feature/final-support-audit-fixes. No production/development data was modified.

## Repeat the regression

```powershell
npm.cmd --prefix frontend test -- src/pages/SupportAgentPage.regression.test.jsx --maxWorkers=1
npm.cmd --prefix frontend run build
cd backend
node --test demo/supportAgent.test.js
```

The browser scenario requires local field keys and an isolated `*_test` PostgreSQL database. It sends no external email. [The final audit](../final/07-audit.md) records the completed branch results. The Jira project has no Bug issue type, so this report is a Task with the `bug-report` label.

[SCRUM-130](https://cs308-team-9.atlassian.net/browse/SCRUM-130)
