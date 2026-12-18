# SCRUM-54: staff provisioning and shared role boundaries

The store could provision only product managers through its existing operator
command. This change adds explicit provisioning for product managers, sales
managers and support agents without exposing staff creation to public HTTP APIs.

## Behavior

- `npm run staff:create` accepts STAFF_ROLE, STAFF_EMAIL and optional STAFF_PASSWORD.
- Passwords use the shared Argon2id policy. A random password is shown only to the
  operator that successfully creates a new account; supplied passwords are not echoed.
- Repeat attempts preserve existing accounts. Cross-role email conflicts fail.
  Concurrent creators resolve through the existing unique email constraint.
- `npm run admin:create` retains its ADMIN_EMAIL/ADMIN_PASSWORD interface.
- Public registration remains CUSTOMER-only, including query/header role claims.
- Shared React RoleRoute supports explicit role lists, loading, login return
  paths and denied access. Existing manager redirects are preserved; checkout
  now also requires CUSTOMER in the UI.
- Existing backend session/role guards remain authoritative. No sales/support
  feature screens, schema migration, database reset or real mail sending is added.

## Validation

Base main: `7d70d408804d160850850ba231110128b928e01e`.

Executed on the working tree containing these changes:

- Backend focused checks: **29 passed, 0 failed**:
  `node --test test/staffAccounts.test.js test/authRoutes.test.js test/authentication.test.js test/authSessionRoutes.test.js`
- Frontend: **155 passed, 0 failed** across 25 files:
  `npm.cmd test -- --maxWorkers=1`
- Frontend production build: passed, `npm.cmd run build`.
- Syntax checks for staff implementation/CLI/integration test and `git diff --check`: passed.
- Frontend lint: exit 0, with eight warnings in existing code.

PostgreSQL integration initially failed during database setup. After the operator
started the project's database from their own terminal, the following command
was rerun successfully: **16 passed, 0 failed**. The execution session itself
still cannot access the Docker API.

```powershell
# From backend, after PostgreSQL and the configured separate *_test DB are available
node --test --test-concurrency=1 test/staffProvisioningIntegration.test.js test/authorization.test.js test/checkoutRoute.test.js
```

It covers actual CLI account persistence, concurrent provisioning, legacy admin
compatibility, all four roles on real application boundaries, staff checkout
denial and role changes on existing sessions. Existing authorization/checkout
tests additionally cover the permission matrix and purchase invariants.

## Delivery status

The environment denied writes to `.git/FETCH_HEAD`, the requested branch ref and
`.git/index.lock`. Changes remain unstaged on the local main working tree. No
commit or push was created. GitHub CLI PR lookup returned HTTP 401. Branch/push/PR
completion remain required before acceptance. PostgreSQL validation is complete.
