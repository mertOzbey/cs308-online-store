# SCRUM-128 - Customer cart changes and context retries do not update the agent desk

## Environment

Found 1 January 2027 on main 3e8a3bc. Isolated cs308_test, local SMTP. Course requirements 13, 18.

## Reproduce

Open a claimed registered customer's conversation with an empty cart. Add a real storefront product as the customer. Also retry a failed context request.

## Expected

The visible customer context updates, and Refresh context retries without losing the transcript.

## Actual and cause

The API contains the new cart, but the panel remains empty. Context loads only once; retry batches clearSelection and selectConversation back to the same ID, so no reload runs.

## Fix and regression

Refresh context on committed conversation events, provide direct refresh/retry, coalesce requests and refresh periodically for orders/favorites.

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

[SCRUM-128](https://cs308-team-9.atlassian.net/browse/SCRUM-128)
