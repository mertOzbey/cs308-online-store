# SCRUM-126 - Support agent close and back controls are not rendered

## Environment

Found 1 January 2027 on main 3e8a3bc. Isolated cs308_test, local SMTP. Course requirements 6, 13, 18.

## Reproduce

Claim a waiting conversation as SUPPORT_AGENT and open it.

## Expected

Close conversation and Back to queue are visible and work.

## Actual and cause

Both controls are absent. A lowercase <motionButtons> element never calls the React component.

## Fix and regression

Rename the component to MotionButtons; verify close and back through the real hook.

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

[SCRUM-126](https://cs308-team-9.atlassian.net/browse/SCRUM-126)
