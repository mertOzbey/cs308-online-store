# SCRUM-117 - Week 11 integrated progress rehearsal

Rehearsed on **9 December 2026**. Starting main SHA:
`11b0ad5a53953f2fbcb27b327eee608b304a9ec6`.
All five predecessor deliveries were present: SCRUM-112 (PR #39), SCRUM-113
(PR #40), SCRUM-114 (PR #41), SCRUM-115 (main commits b8ea55e through 184b225)
and SCRUM-116 (PR #43). No PR was open when this branch started.

Rehearsal implementation revision:
`2e3a92cd63d760bb4cf54200a259b52a1d0af427`.
This revision changes the rehearsal and evidence only; the application source is
the integrated main above. The subsequent report commit does not change runtime code.

**Functional rehearsal passes; overall demo readiness remains conditional.**
Requirement 9 still has unresolved source data. Five historical fixed-defect
reports were subsequently documented as SCRUM-118 through SCRUM-122; their
retrospective timing and course eligibility remain for teaching staff to assess. A successful synthetic product does not establish metadata
completeness for the real catalog.

## Environment and preparation

Use Node 24, the locked frontend/backend dependencies, PostgreSQL 17 and Google
Chrome. Edge is supported by setting DEMO_BROWSER_CHANNEL=msedge. Run dependency
installation in a fresh checkout, then generate the Prisma client:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix backend ci
docker compose -f backend/compose.yaml up -d --wait db
npm.cmd --prefix backend run db:generate
```

Put local development DATABASE_URL and a separate TEST_DATABASE_URL in
backend/.env, following backend/.env.example. The test database name MUST end in
_test. Never copy real SMTP credentials into .env.example.

Each browser test uses test/helpers/testDatabase.js: it creates a random schema
inside the dedicated test database, deploys the real migrations and drops ONLY
that schema after the run. It never resets the development/public schema.

demo/helpers/demoStore.js seeds two customer accounts (buyer@example.test and
rival@example.test), a product manager (manager@example.test), a Demo Lamp with
five units priced at TRY 12.50 and a separate last-unit product. progress.test.js
adds Demo Sold Out with zero stock plus an unrelated category/product to prove
category exclusion. The seed supplies fictional product specifications; these
are test fixtures, not researched claims about commercial products.

Account preparation is automatic through seedDemo and password hashing. Do not
paste fixture credentials, session cookies, real customer data or SMTP secrets
into this report. The scenario signs in through the actual login form and uses
separate browser contexts. Rerunning creates clean accounts and stock in a new
schema; it does not delete teammates' accounts.

## Commands and results

Run the backend commands from backend so dotenv finds backend/.env:

```powershell
# From repository root
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build

# From backend
npm.cmd test
npm.cmd run demo:regression
npm.cmd run db:sync-catalog-metadata -- --dry-run
```

| Check | Result |
| --- | --- |
| Frontend unit/component suite | 150 passed, 0 failed (24 files) |
| Backend suite | 212 passed, 0 failed |
| Production frontend build | Passed |
| All browser demo files | 4 passed, 0 failed on 2e3a92c |
| Current-store metadata dry-run | 140 examined; 10 eligible fields; 0 already-current fields; 0 conflicts; 0 missing serials; 140 unresolved products |
| Catalog upgrade integration | catalogMetadataSync.test.js passed in the backend suite: fresh seed, existing records, repeat apply, missing serial, manual conflict, atomic rollback and actual detail API |
| Live email opt-in guard | Invocation without --send and --recipient exits nonzero before connecting/sending |

Normal backend tests inject the disabled mail service; SMTP-specific tests inject
isolated transports. Browser tests explicitly construct loopback SMTP and parse
its in-memory mailbox. None of the commands above opt into Gmail. The real-mail
script lives outside both test/ and demo/ discovery patterns.

The first validation run used starting main with the rehearsal edits in the
working tree. The final browser run uses the recorded implementation commit.
No functional failure occurred in the expanded rehearsal before that commit.
Earlier command setup mistakes (wrong working directory) occurred before any
checkout and had orderId null; correcting the working directory resolved them.
They are not product defect reports.

## Expected screen sequence and observed checks

| Order | Screen/action | Required evidence |
| --- | --- | --- |
| 1 | Products -> category filter | Only the chosen category's three products appear; another category is excluded. |
| 2 | Sort high-to-low, low-to-high, most popular | UI order matches price and descending salesCount. Popularity means units sold, not rating. |
| 3 | Search Demo Sold Out by name, then by description | Zero-stock product remains visible and Sold out is disabled in listing and detail. |
| 4 | Demo Lamp detail | Name, description, price, ID, model, serial, stock, warranty and distributor are rendered. The fixture has 5 units. |
| 5 | Guest adds lamp -> cart -> quantity 2 -> reload -> sign in | Cart survives reload and login. Checkout uses the same buyer and product. |
| 6 | Declined mock payment | HTTP 402 PAYMENT_DECLINED, no order/invoice email, stock remains 5, cart retains 2. No real payment information is used. |
| 7 | Approved mock payment | Order 1, TRY 25.00, quantity 2, stock 3, salesCount 2, empty cart, invoice screen. |
| 8 | View PDF invoice -> isolated mailbox | Browser receives PDF HTTP 200; attached PDF has matching invoice number, product and total; recipient is the seeded buyer. |
| 9 | Customer Orders screen | Same order/product appears as Processing, then In transit and Delivered after manager actions. SCRUM-116 also verifies purchase date, totals, invoice navigation, mobile layout and account switching. |
| 10 | Manager Deliveries in separate context | Advance processing -> in-transit -> delivered; undelivered buyer cannot review. |
| 11 | Delivered buyer rates and comments | Four-star average appears immediately; text remains pending and absent from public results. |
| 12 | Manager Moderation -> second customer's product page | Approve comment; only then does the same text appear publicly with the unchanged rating. |
| 13 | Two customers concurrently buy separate last unit | One HTTP 201, one 409 STOCK_CONFLICT, one order, zero remaining stock, exactly one sale. Winner order 3 in the committed run (2 in the earlier run). |
| 14 | Rival customer history/direct invoice requests | Empty history; other customer's order, invoice and PDF return 404 without exposing invoice content. |

Final committed browser diagnostics: order-history orderId 1; full rehearsal orderId 1 and raceOrderId 3; zero failed steps.

Order IDs are scoped to disposable schemas and can repeat between tests. The
runner logs revision, failing step, orderId and raceOrderId. A pre-order failure
uses null. The successful purchase and race IDs above must not be used against
the team's real development data.

## Real email: separate, explicit and single-recipient

The requester explicitly selected their own test recipient in chat. One live
invoice was generated through real login and checkout in a disposable test
schema; no development customer was edited. The local Gmail transport was used
only for this separately invoked command:

```powershell
# From backend; replace with your own explicitly approved recipient.
node scripts/rehearse-live-email.js --send --recipient YOUR_OWN_TEST_EMAIL
```

No recipient or SMTP credential is hardcoded in the script. It requires both
flags and SMTP_MODE=smtp in local configuration. The application derives the
invoice recipient from the signed-in customer's persisted order data. The
temporary customer's registered address is set to the explicitly chosen address.
No retry was sent.

Independent evidence:

1. **SMTP handoff accepted:** the real nodemailer receipt accepted the chosen
   recipient, the persisted invoice email status became sent and stock went
   from 5 to 3. Order ID 1; invoice
   INV-d20bc978-3307-47cc-9353-5b6bc97d10d7.
2. **Inbox delivery:** on 9 December the requester separately confirmed that this
   exact invoice reached the inbox (not spam). This is user-observed evidence;
   the script does not inspect a mailbox.

The live command ran once before committing the unchanged script, with HEAD
11b0ad5 and rehearsal edits present. Its exact script is preserved in 2e3a92c.
SMTP acceptance alone never proves inbox delivery. There is no assertion that
future recipients will avoid spam filtering. Local test data was cleaned up;
the delivered email remains in the requester's mailbox.

## Requirement 9 and Bedirhan's synchronization command

The read-only production/development-store preview identified 10 verified fields
that can be upgraded by serial number. No live metadata update or data reset was
performed. The isolated catalogMetadataSync integration test DID apply updates
and prove idempotency, conflict protection and rollback.

For an explicitly chosen development store, inspect the dry-run first, then:

```powershell
# From backend; only when the operator chooses to update that store
npm.cmd run db:sync-catalog-metadata -- --apply
npm.cmd run db:sync-catalog-metadata -- --dry-run
```

These updates do not solve unresearched fields:

| Research owner | Products | Missing warranty | Missing distributor |
| --- | ---: | ---: | ---: |
| Damla / SCRUM-113 | 70 | 67 | 70 |
| Berre / SCRUM-114 | 70 | 70 | 63 |
| Total | 140 | 137 | 133 |

Every unresolved product is listed by serial, category, name, missing fields and
research reason in [metadata-gaps.csv](metadata-gaps.csv). The original research
sources are in prisma/catalog-metadata/batch-a.json and batch-b.json.
Zero real-catalog products have both fields resolved; do not present the fully
populated fictional demo lamp as proof that the catalog requirement is complete.
Escalate source gaps to the respective research owners. No unsupported warranty,
distributor or Not applicable value was invented.

## Development evidence and acceptance decision

See [development-evidence.md](development-evidence.md),
[new-unit-tests.json](new-unit-tests.json) and
[sprint-evidence.json](sprint-evidence.json).

- Each member exceeds five non-merge commits even in the conservative
  24 November-9 December subset of the first demo period.
- At least 26 distinct NEW unit cases are traced to additions after the
  pre-24-November baseline. This is a lower bound, not the current total suite.
- Jira exposes 55 sprint-assigned non-epic cards. Excluding two duplicate old
  planning cards and this unmerged card leaves 52 candidates, above 30. Meeting
  quality, original assignment timing and teacher acceptance remain human checks.
- **Bug report follow-up:** the initial audit found no standalone reports. Five
  retrospective fixed-defect reports are now recorded as SCRUM-118 through
  SCRUM-122; see [the report index](../../docs/bug-reports/README.md). Their
  original fix dates and today's report dates are separate. Course eligibility
  is not asserted merely from creating the records.
- **Requirement 9 is partial:** the source-data gaps above remain open.

Do not mark overall progress-demo acceptance or SCRUM-117 Done solely from
passing tests. This report supplies current evidence and explicit remaining
gates. No Jira feature status was closed by this rehearsal.


## Owner-approved demo metadata completion - 9 December 2026

After the historical audit, the project owner explicitly approved clearly labelled
fictional Sulina guarantee and supply data for the academic store. See
[the policy](../../docs/catalog-demo-policy.md).

All 140 products now have populated warranty and distributor display fields:
10 source-backed fields are unchanged and 270 fields explicitly start with DEMO.
The research files retain their original null values, source URLs, checked dates
and reasons. Each unresolved field opts into sulina-academic-demo-v1 separately.
The synchronization report distinguishes display unresolved from researchUnresolved.

This completes display-data coverage under the approved simulation scope, not
real-world distributor/warranty verification. The original 137/133 source gaps
remain in metadata-gaps.csv with their demo-coverage status. Teacher acceptance
of the disclosed policy and retrospective bug reports is not asserted.

Fresh installs receive the complete catalog through the existing seed. Existing
installs must run db:sync-catalog-metadata --dry-run, then --apply, without resetting
the database. Stock, price, product IDs, sales counts and purchase snapshots are
protected. The additional catalog browser check verifies all 140 product detail
API responses and visible demo labels on desktop/mobile.
