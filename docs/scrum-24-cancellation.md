# SCRUM-24 cancellation and mock settlements

## Service contract

Call the service with a Prisma client and the authenticated customer's ID.

```js
import { cancelOrder } from './src/cancellationService.js';

const receipt = await cancelOrder(db, { customerId: user.id, orderId });
```

Both IDs must be positive PostgreSQL integers. The route authenticates the
session, checks the trusted Origin and requires the CUSTOMER role.
It derives `customerId` from that session. The service also scopes both the
write and replay to the stored owner with the current CUSTOMER role. It reads
all quantities, amounts and currency from the database. No client-supplied
amount, idempotency key, product list, payment token or card is needed.

The first successful call and every successful retry return the same JSON-safe
receipt. The reference below is illustrative. Timestamps are UTC ISO strings
with millisecond precision. Amounts are exact two-place decimal strings.

```json
{
  "orderId": 42,
  "status": "cancelled",
  "cancelledAt": "2026-12-21T08:15:00.000Z",
  "settlement": {
    "kind": "CANCEL_VOID",
    "operationKey": "cancel:42",
    "amount": "28.98",
    "currency": "TRY",
    "mockReference": "mock-void-967f4123-c722-4535-9828-c121658d5ed1",
    "confirmedAt": "2026-12-21T08:15:00.000Z"
  }
}
```

| `CancellationError.code` | Meaning |
| --- | --- |
| `INVALID_CANCELLATION` | Either ID is invalid. No transaction starts. |
| `ORDER_NOT_FOUND` | The order is missing or outside the customer scope. Never reveal another customer's receipt. |
| `ORDER_NOT_CANCELLABLE` | The order has advanced to in-transit or delivered. |
| `INVENTORY_CONFLICT` | A product cannot accept the reversal within its counter bounds. |
| `CANCELLATION_INCONSISTENT` | Invalid paid snapshot or missing or mismatched void for a cancelled order. Investigate before attempting any repair. |

Database failures propagate to the caller. A uniqueness error alone cannot
prove success. Never return raw database errors or infer a successful void from
a conflict. If the commit outcome is unknown, repeat the same owner/order call.

## Transaction and durable replay

1. At PostgreSQL Read Committed, conditionally update the owned `processing`
   order to terminal `cancelled` and record `cancelledAt`. Dispatch competes
   for the same row with the same expected status. After lock contention
   PostgreSQL rechecks the predicate. Only the winner can leave processing.
2. If no row changed, read the scoped order again in the next statement.
   A cancelled order must have its own `cancel:<orderId>` void with matching
   amount, currency and audit time. Return the stored receipt without writing.
   This works across processes and restarts. Never reconstruct a missing void.
3. For a new cancellation, require a nonempty paid order. Process its items
   in ascending product ID order, matching checkout. For each positive quantity
   `q`, one conditional update adds `q` to stock and subtracts `q` from net
   sales only if `stockQuantity <= 2147483647 - q` and `salesCount >= q`.
   Removed items regain stock and stay removed. Prices and listing states stay
   unchanged.
4. Insert one confirmed mock void in the same transaction. The insert itself
   represents the simulated financial operation. Use the exact `Order.total`
   and the same timestamp as `cancelledAt`. Any failure rolls back the status,
   audit time, every product change and the ledger insert together.

The only order fields changed are `status`, `cancelledAt` and Prisma's
`updatedAt`. The purchase snapshot, order items, invoice number, invoice
contents and email delivery record remain intact. A void offsets the original
sale once. Keep the original total on the invoice.

## Shared ledger for SCRUM-44

`MockSettlement` stores confirmed operations. Treat rows as append-only.
Each row has an integer `id`, a required `orderId` foreign key with restricted
deletion, a unique `operationKey`, a unique nonblank `mockReference`, positive
finite `Decimal(24,2)` amount, `TRY` currency and `confirmedAt` as
`timestamptz(3)`. Keep amounts as decimals or integer minor units throughout.

| Kind | Canonical operation key | `returnRequestId` | Amount source |
| --- | --- | --- | --- |
| `CANCEL_VOID` | `cancel:<orderId>` | NULL | Full stored `Order.total` |
| `RETURN_REFUND` | `return:<returnRequestId>` | Unique positive integer | Future eligible return quantity times purchase-time `OrderItem.unitPrice` |

Keys use plain decimal IDs without padding. The database enforces these key
shapes and uniqueness. One order can have multiple distinct return requests.
The nullable return ID reserves the link until the return model exists. Its
future migration must add the relation. The refund service must verify request
ownership, order, delivered/received eligibility and quantity, then claim the
request and insert the refund in its own transaction. Never refund a cancelled
order. This change supplies no refund workflow or external payment integration.

## HTTP and storefront

`POST /api/orders/:orderId/cancel` accepts a canonical positive decimal order
ID and an empty JSON object or an absent body. Query parameters, extra fields
and non-JSON payloads are rejected. A successful first call or replay returns
`200` with the receipt above and `Cache-Control: no-store`. The order history
shows a confirmation after the server returns the receipt. The original
invoice and PDF stay accessible through the existing authorized routes.

| HTTP status | Result |
| --- | --- |
| 400 | Invalid JSON or cancellation fields |
| 401 | Missing or expired customer session |
| 403 | Staff session or untrusted Origin |
| 404 | Invalid ID, missing order or another customer's order |
| 409 | Order has advanced or inventory counters cannot be reversed safely |
| 503 | Temporary database failure or inconsistent cancellation state |

`processing` can become `in-transit` or `cancelled`. `in-transit` can
become `delivered`. `cancelled` and `delivered` are terminal for delivery.
Managers can read cancelled rows and their invoices without an advance action.
Returns retain their delivered-order eligibility rule.

If a request fails, the customer can retry the same cancellation or refresh
the order list to check for a committed cancellation or concurrent dispatch.
Pending controls prevent duplicate clicks. Switching accounts aborts the
client request and discards the previous account's UI state. An operation
already committed on the server stays committed.

## Checkout replay

Checkout still scopes the idempotency key to the session customer. A replay
served from memory reads the current order status from PostgreSQL. A cancelled
order replay after an application restart checks the original item IDs and
quantities and requires the approved test payment token. It returns the same
`201` checkout shape with the purchase snapshot and `cancelled` status,
without quoting the current catalog, calling the mock bank, changing
inventory or sending another invoice. A mismatch returns `409` and the
original checkout can still be replayed.

The additive migration `20261223100000_checkout_mock_reference` stores only
the approved mock reference on a newly created order. Older orders have a
null reference and use the deterministic reference from the default mock
adapter on cold replay. No payment token or synthetic card detail is stored.

## Verification and integration boundaries

Apply `20261221090000_cancellation_settlements` through the normal migration
chain. Existing orders keep their status and start with a null audit time.
Use Node 24 and PostgreSQL 17. For local checks set both `DATABASE_URL` and
`TEST_DATABASE_URL` to a dedicated disposable database ending in `_test`.
The test helper migrates a separate random schema per integration file.

```sh
npm --prefix backend run db:validate
npm --prefix backend run db:generate
node --test backend/test/cancellationRoutes.test.js backend/test/cancellation.integration.test.js backend/test/checkoutRoute.test.js
npm --prefix backend test
npm --prefix frontend test -- --maxWorkers=1
npm --prefix frontend run build
(cd backend && node --test --test-concurrency=1 --test-timeout=60000 demo/*.test.js)
```

The PostgreSQL suites cover rollback, competing dispatch, role and ownership
checks, repeat requests, exact void amount and replay through a fresh server.
The browser check uses the production frontend, a separate PostgreSQL schema
and loopback SMTP. It verifies checkout, cancellation confirmation, history
after a reload, exact ledger and inventory results, original PDF contents,
manager terminal status and access denials. Invoice mail remains on the
existing delivery path. Customer confirmation appears in order history.
Campaign notification regression checks compare recipients and each recipient's
payload independently of the order in which fixture users are created.
