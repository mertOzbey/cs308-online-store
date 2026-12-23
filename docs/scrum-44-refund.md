# SCRUM-44 / SCRUM-45 — Mock refund and confirmation

## Eligibility and HTTP contract

`POST /api/sales/returns/:id/refund` is restricted to a current, session-authenticated
`SALES_MANAGER` with a trusted Origin. Use the canonical positive integer return
ID and an empty JSON object (or no body). The server never accepts a client price,
quantity, currency, customer, payment token or card. Query parameters and extra
fields are rejected. Only a physically `received` request belonging to a
`delivered` order qualifies. Receipt alone never settles a refund. A valid
`refunded` request can only replay its own persisted receipt.

The first successful request and retries return HTTP 200, `Cache-Control: no-store`,
and the same receipt (illustrative IDs and reference):

```json
{
  "id": 41,
  "orderId": 17,
  "productId": 5,
  "qty": 1,
  "status": "refunded",
  "refundedAt": "2026-12-23T12:00:00.000Z",
  "refund": {
    "amount": "75.00",
    "currency": "TRY",
    "reference": "mock-refund-00000000-0000-4000-8000-000000000001",
    "confirmedAt": "2026-12-23T12:00:00.000Z"
  }
}
```

400 invalid inputs; 401 missing session; 403 wrong role or Origin; 404 invalid
or missing resource; 409 ineligible state, quantity/amount cap, state conflict or
inventory bounds; 503 temporary database failure or inconsistent ledger/purchase
state. Never infer success from a database error. Retry the same return ID or
refresh the queue. The service checks the current sales role again in its transaction.

`GET /api/sales/returns` and the owner-only `GET /api/orders/:orderId/returns`
expose the above nested `refund` object on verified refunded rows. The owner
and sales manager see the amount and mock reference; neither endpoint exposes
private outbox payloads or recipient snapshots. The UI uses the persisted amount
and disables duplicate confirmation, aborts stale requests on workspace change,
and allows refresh/retry. Refunded rows have no execution action.

## Transaction and durable reporting contract

`refundReturn(db, { returnId, actorId })` reads every relevant purchase and refund
from the database. Minor-unit BigInt arithmetic multiplies the original
`OrderItem.unitPrice` (the actual paid, possibly discounted price) by
`ReturnRequest.qty`. It verifies the original item/order ownership, positive
amount, item line total, delivered state, cumulative refunded quantity per
product and cumulative order refund value. Current `Product.price` is irrelevant.

A serializable transaction with bounded serialization-conflict retries uses
an atomic `received -> refunded` compare-and-set. It restores stock and subtracts
net sales count once, guarding integer overflow/underflow and preserving prices
and listing state (including removed products). It then inserts exactly one
confirmed `MockSettlement` and enqueues the refund notification in that same
transaction. Any failure rolls back status, audit time, inventory, settlement
and notification together. The additive migration adds a restricted foreign
key from the existing unique nullable `returnRequestId` to `ReturnRequest.id`;
the unique `operationKey` and reference remain unchanged.

For the sales report (SCRUM-41), count confirmed `RETURN_REFUND` ledger entries
by `confirmedAt`, with `amount` and `currency` from the ledger. Join using
`MockSettlement.returnRequestId -> ReturnRequest.id`, then the composite
`(orderId, productId) -> OrderItem`. Use the original quantity and unit price
for refund cost/quantity calculations; verify that the ledger order matches
the return order, and flag inconsistent records. Do not count receipt or
approval as a refund. `operationKey` is `return:<id>` and `mockReference` is
unique. `confirmedAt` equals `ReturnRequest.refundedAt`. Cancellation voids keep
their existing `cancel:<orderId>` contract. No purchase totals, invoice PDF,
purchase snapshots or order delivery status are rewritten by refund.

## Notification contract

`enqueueRefundNotification(tx, settlement)` uses the persisted purchase-time
`Order.customerEmail` and the precise quantity, amount and reference. Its unique
dedupe key is `refund:return:<id>:<customerId>`. The existing worker dispatches
committed rows outside the transaction, without real payment or card processing.
SMTP failure does not undo refund, inventory or ledger changes. Recovery retries
the durable notification with the same Message-ID; SMTP delivery itself is not
guaranteed exactly once. See [notification outbox](scrum-39-45-notifications.md).

## Verification commands

Use a dedicated `*_test` PostgreSQL database and loopback/injected SMTP only.
No development database reset is required. From the repository root:

```sh
npm --prefix backend run db:generate
npm --prefix backend run db:validate
npm --prefix backend test
npm --prefix frontend test -- --maxWorkers=1
npm --prefix frontend run build
(cd backend && node --test --test-concurrency=1 --test-timeout=90000 demo/*.test.js)
```

The focused integration tests cover paid-price partial refunds, concurrent
duplicates and cumulative caps, cold replay, roles/Origin, invalid body and
status, inventory and enqueue rollback, immutable invoices, owner DTO and mail
retry. The browser scenario buys at the discounted price, completes delivery,
return and receipt, confirms a partial refund, checks original invoice/ledger
and inventory, and dispatches one captured loopback-SMTP confirmation.
