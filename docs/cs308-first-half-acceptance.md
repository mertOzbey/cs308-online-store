# CS308 first-half acceptance (CS308-3DAY-06)

Integrated acceptance of SCRUM-24, 38, 39, 40, 41, 42, 43, 44 and 45 on one
PostgreSQL store, with a real Chrome session per account and loopback SMTP only.
Branch `feature/3day-06-invoices-reports-acceptance`, based on `origin/main`
**`4a68fb3`** (PR #57, CS308-3DAY-05). All nine items pass; two pre-existing
SCRUM-38 defects found during acceptance were fixed on this branch.

## Starting point

| Check | Result |
| --- | --- |
| CS308-3DAY-01 … 05 markers on `main` | `dd45cc8` (01), `14f01f3` (02), `3c99699` (03), `77cbb4f` (04), `a82c81d` (05) |
| PR #50, #51, #52 merged (PLAN-01/02/03) | `1715f1a`, `fcec251`, `0e7bc67` |
| Later PRs merged | #53 returns, #54 notifications, #55 cancellation, #56 refund, #57 discounts |
| Migration chain | 17 migrations, last `20261223120000_refund_settlement_link`; this branch adds none |
| Baseline `npm --prefix backend test` on `4a68fb3` | **301/307** (6 failures, see "Defects fixed") |
| Baseline discount demo on `4a68fb3` | **failed** (see "Defects fixed") |

## Commits on this branch

| Commit | Scope |
| --- | --- |
| `4880856` | SCRUM-38 fix: stock-conflict `unitPrice: "undefined"` and stale discount tests |
| `29a755a` | SCRUM-40 Istanbul sales date helpers and the sales API client |
| `916921c` | SCRUM-40 sales-manager invoice screen, route guard and React tests |
| `83d8c08` | SCRUM-40 Chrome test of the invoice screen and its documentation |
| `fb2fb99` | SCRUM-41 revenue, cost and profit calculation with unit tests |
| `d578c17` | SCRUM-41 `GET /api/sales/reports` with PostgreSQL tests |
| `0874540` | SCRUM-41 report screen with accessible daily chart, docs |
| `35c36ab` | SCRUM-38 fix: discount confirmation cleared by the list refresh |
| branch head | This checklist and the integrated browser acceptance test |

## Results (branch head, 24 December 2026)

| Command | Result |
| --- | --- |
| `npm --prefix backend run db:validate` | The schema is valid |
| `npm --prefix backend test` | **319/319** passed |
| `npm --prefix frontend test -- --maxWorkers=1` | **224/224** passed (34 files) |
| `npm --prefix frontend run build` | built |
| `npm --prefix backend run demo:regression` (build + 12 Chrome tests) | **12/12** passed |
| Intermediate commits | backend 307/307 at `4880856`, 314/314 at `fb2fb99`, 319/319 at `d578c17`; frontend 209/209 at `29a755a`, 218/218 at `916921c`, 223/223 at `0874540`, 224/224 at `35c36ab` |

Tests run on isolated PostgreSQL `*_test` schemas (`test/helpers/testDatabase.js`)
with injected or loopback SMTP; the development database was not reset.

## Integrated scenario

`backend/demo/first-half-acceptance.test.js` runs these steps in order, each account
in its own browser context (two customers, PRODUCT_MANAGER, SALES_MANAGER,
SUPPORT_AGENT):

1. The buyer saves Demo Lamp as a favorite; the rival does not.
2. The sales manager applies a 25% campaign in the Pricing screen (100.00 → 75.00)
   and sees the confirmation. One discount digest is mailed, to the buyer only.
3. The buyer pays for 2 units at 75.00 (total 150.00). The sales manager ends the
   campaign; the catalog price returns to 100.00, stock 10 → 8, sales count 2.
4. The product manager marks the order in transit, then delivered.
5. The buyer requests a return of 1 of 2; the rival is denied the return list (404)
   and the refund (403). The sales manager approves, confirms receipt and refunds
   **75.00**. A replay returns the same receipt. Stock 9, sales count 1, once.
   The buyer's invoice (JSON and PDF) is unchanged at the 75.00 unit price.
6. The refund mail fails at SMTP (`failed: 1`, no mail), is not retried before the
   backoff, then is sent once with quantity 1, 75.00 TRY and the mock reference.
7. The rival buys 1 unit at 100.00 and cancels it once in the Orders screen; the
   buyer cannot cancel it (404), a replay returns the same void, stock is restored.
   The product manager's delivery row shows Cancelled with no actions, and a status
   change returns 409.
8. The ledger holds exactly one RETURN_REFUND (75.00) and one CANCEL_VOID (100.00).
9. Customers, the product manager and the support agent get 403 from sales invoices,
   reports and returns; the rival gets 404 for the buyer's invoice.
10. Sales invoices for yesterday–today list both customers (the cancelled one marked
    Cancelled); the buyer's invoice shows 75,00 and its PDF downloads.
11. The report API returns gross 250.00, cancellations 100.00, refunds 75.00, net
    revenue 75.00, sold cost 125.00, reversed cost 87.50, net cost 37.50, profit
    37.50; the Reports screen shows the same six totals and one bar pair per day
    whose titles equal the API values.

## Checklist

| Item | Accepted behaviour | Evidence |
| --- | --- | --- |
| **SCRUM-24** cancellation | Owner cancels a processing order once; full-total void; stock restored; replay is identical; manager view terminal (409); other owner 404 | steps 7–8; `demo/cancellation.test.js`; `docs/scrum-24-cancellation.md` |
| **SCRUM-38** discounts | Sales manager applies/ends a campaign with confirmation; storefront badge; checkout at the sale price; price restored | steps 2–3; `demo/discounts.test.js`; `docs/scrum-38-discounts.md` |
| **SCRUM-39** discount mail | Only customers with a matching favorite get one digest | step 2; `docs/scrum-39-45-notifications.md` |
| **SCRUM-40** sales invoices | Istanbul-day filter, two customers, paging, snapshot at the paid price, PDF, print, role denial | step 10; `demo/sales-invoices.test.js`; `docs/scrum-40-sales-invoices.md` |
| **SCRUM-41** revenue and profit | Gross by purchase day, voids/refunds by ledger day, 50% purchase-price cost, profit/loss, daily chart = API | step 11; `test/salesReport*.test.js`; `docs/scrum-41-sales-reports.md` |
| **SCRUM-42** return request | Delivered order, selective quantity (1 of 2), owner only | step 5; `demo/returns.test.js`; `docs/scrum-42-43-returns.md` |
| **SCRUM-43** return review | Approve and physical receipt by the sales manager; receipt alone does not refund | step 5; `demo/refund.test.js` |
| **SCRUM-44** refund | Paid unit price × quantity (75.00), once, stock and sales count once, invoice unchanged | steps 5 and 8; `docs/scrum-44-refund.md` |
| **SCRUM-45** refund mail | Mail after a failed attempt is retried after backoff and sent once to the purchase-time address | step 6 |

## Defects fixed (in scope: SCRUM-38)

1. **Checkout stock conflicts returned `unitPrice: "undefined"`** (`34fcfbd`).
   The cart re-quote change added `unitPrice` to every stock result; checkout and
   order paths do not select the price, so the 409 body contained the text
   `"undefined"`. Six backend tests failed on `4a68fb3` (three for this, two
   fake-Prisma tests missing `campaignItem`, one test that sent a `0.00` previous
   price which the contract rejects as malformed).
2. **Discount confirmation never visible** (`ae172bc`). Applying or ending a
   campaign set the success notice and immediately cleared it with the list
   refresh. The discount demo test also expected `75.00 TRY` (the screen shows
   `₺75,00`) and checked out without a session. Fixed, with a React test that
   fails without the fix.

## Remaining blockers and notes

- **Coordinator step (open):** after the PR is merged, confirm on `main` that all
  six markers CS308-3DAY-01 … CS308-3DAY-06 and the PR #50–52 merges are present.
  The plan is complete only after that check.
- **Local migrations:** in the sandbox used for this run the Prisma schema-engine
  download host was blocked, so migrations were applied by a local stand-in that
  runs the committed SQL in order. Code and SQL are unaffected; run the real
  `npm --prefix backend run db:deploy` once on a developer machine. This branch
  adds no migration.
- **CI:** not checked here; the results above are local runs.
- **Timing-sensitive test:** the existing `App.sales.test.jsx` case "shows the pricing
  page and sales navigation to sales managers" failed once when two full test suites
  ran at the same time on a two-core machine, and passed on every isolated run.
- **Report scope:** cancellations and refunds confirmed in the period are counted
  even when the purchase was earlier, so a period or day can show negative revenue
  or a loss. This is intended and documented in `docs/scrum-41-sales-reports.md`.
