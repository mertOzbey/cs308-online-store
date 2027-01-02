# SCRUM-129 - Selecting the active assigned conversation blanks its transcript

## Environment

Found 1 January 2027 on main 3e8a3bc. Isolated cs308_test, local SMTP. Course requirements 6, 13, 18.

## Reproduce

Open an assigned conversation, wait for messages and customer context, then click the same conversation row again.

## Expected

The selected conversation remains visible.

## Actual and cause

selectConversation clears chat state but selectedId does not change, so the effect never reloads the conversation.

## Fix and regression

Treat selecting the current ID as a no-op. Cover the loaded customer and transcript through a real-hook component regression.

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

[SCRUM-129](https://cs308-team-9.atlassian.net/browse/SCRUM-129)
