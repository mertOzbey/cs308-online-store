# SCRUM-41: revenue and profit/loss report

Sales managers see revenue, cancellations, refunds, cost and profit or loss for a
period of Istanbul calendar days, with a daily chart, at `/sales/reports`. The
numbers come only from stored purchases and the confirmed mock-payment ledger.

## Dependencies

- SCRUM-40 / PR #52: the shared date helper `backend/src/localDateRange.js`.
- SCRUM-24 (cancellation voids) and SCRUM-44 (return refunds): the confirmed
  `MockSettlement` ledger, its `cancel:<orderId>` and `return:<id>` keys and the
  `returnRequestId -> ReturnRequest -> OrderItem` link.
- SCRUM-38 discounts: orders store the price actually paid in `OrderItem.unitPrice`.

## Endpoint

`GET /api/sales/reports?from=YYYY-MM-DD&to=YYYY-MM-DD`
(`backend/src/salesReportRoutes.js`, calculation in `backend/src/salesReport.js`).

| Caller | Result |
| --- | --- |
| No session | `401 {"error":"Authentication required."}` |
| CUSTOMER, PRODUCT_MANAGER, SUPPORT_AGENT | `403 {"error":"Access is not permitted."}` |
| SALES_MANAGER | `200` report |

Every response, errors included, has `Cache-Control: no-store`. Only `from` and `to`
are accepted; any other parameter is `400 UNKNOWN_PARAMETER`.

### Period

`from` and `to` are both included and use the same rules as the invoice API: real
`YYYY-MM-DD` dates from 2000 to 2100, `from <= to`, at most **366 days**, in
**Europe/Istanbul**. A day runs from local midnight to the next local midnight
(exclusive); for example 2 December is `2026-12-01T21:00:00Z <= t < 2026-12-02T21:00:00Z`.
Errors: `400` with `code` `DATE_REQUIRED`, `DATE_INVALID`, `DATE_RANGE_ORDER` or
`DATE_RANGE_TOO_LONG`.

### What is counted

| Figure | Source | Day it is counted on |
| --- | --- | --- |
| Gross revenue | Original `Order.total` of each order purchased in the period (the discounted price paid; cancelled orders included) | `Order.purchasedAt` |
| Cancellations (`voidedRevenue`) | Confirmed `CANCEL_VOID` settlements: `MockSettlement.amount` (equals the full `Order.total`) | `MockSettlement.confirmedAt` |
| Refunds (`refundedRevenue`) | Confirmed `RETURN_REFUND` settlements: `MockSettlement.amount` (paid unit price × returned quantity) | `MockSettlement.confirmedAt` (equals `ReturnRequest.refundedAt`) |
| Net revenue | Gross revenue − cancellations − refunds | |
| Sold cost | 50% of each purchased line's cost (see below) | `Order.purchasedAt` |
| Reversed cost | Original cost of every line of a voided order, and of the refunded quantity of a returned line | the settlement's `confirmedAt` |
| Net cost | Sold cost − reversed cost | |
| Profit / loss | Net revenue − net cost (negative is a loss) | |

An order bought on one day and cancelled or refunded on a later day adds revenue
and cost on the purchase day and reverses them on the confirmation day. Earlier
days never change, and nothing is counted twice: the purchase is counted once by
`purchasedAt` and each reversal once by its own ledger row. Approval and physical
receipt of a return are not refunds; only a confirmed `RETURN_REFUND` row is.
Ledger rows confirmed in the period are counted even when the purchase was
earlier, so a single day can be negative.

### Cost assumption

The project lets us assume cost is 50% of the sale price. We use the
**purchase-time** `OrderItem.unitPrice` (the discounted price if a campaign was
active), take half of it **rounded half-up to 0.01 TRY per unit**, then multiply by
quantity: `unitCost = (unitPriceKurus + 1) div 2`, line cost `= unitCost × quantity`.
Example: 12.99 → 6.495 → 6.50 per unit; 3 units cost 19.50. The current
`Product.price` is never read, so later catalog price changes or campaign ends do
not change any past figure.

### Exact money

All arithmetic is integer kuruş (`BigInt`); Decimal values are read as exact
two-place strings and JavaScript numbers are refused. Results are TRY strings with
two decimals and an optional leading `-`.

### Response

```json
{
  "from": "2026-12-05",
  "to": "2026-12-08",
  "timeZone": "Europe/Istanbul",
  "currency": "TRY",
  "cost": { "rate": "0.50", "basis": "purchase-time unit price", "rounding": "half-up to 0.01 TRY per unit" },
  "totals": {
    "grossRevenue": "250.00", "voidedRevenue": "100.00", "refundedRevenue": "75.00", "netRevenue": "75.00",
    "soldCost": "125.00", "reversedCost": "87.50", "netCost": "37.50", "profit": "37.50",
    "counts": { "orders": 2, "voids": 1, "refunds": 1 }
  },
  "days": [
    { "date": "2026-12-05", "grossRevenue": "150.00", "voidedRevenue": "0.00", "refundedRevenue": "0.00",
      "netRevenue": "150.00", "soldCost": "75.00", "reversedCost": "0.00", "netCost": "75.00", "profit": "75.00",
      "counts": { "orders": 1, "voids": 0, "refunds": 0 } }
  ]
}
```

`days` has one entry for **every** day of the period in order, including days with
no activity (all `"0.00"`). The example matches the integration test: 2 units bought
at a 75.00 campaign price on 5 December, 1 unit at 100.00 on 6 December that is
cancelled on 7 December, and one of the 75.00 units refunded on 8 December.

### Consistency (fail closed)

Both reads (orders and settlements) run in one `RepeatableRead` transaction. Before
any total is returned, every row is checked:

- each order is TRY, every `lineTotal = unitPrice × quantity`, and `total` is the sum of its lines;
- a void belongs to a `cancelled` order, has no return link and equals `Order.total`; one void per order;
- a refund links to a `refunded` return request of the **same order**, the returned
  product is a line of that order, the quantity is at most the purchased quantity,
  and the amount equals the paid unit price × returned quantity.

If anything fails, the report is not calculated:

```json
{ "code": "REPORT_INCONSISTENT", "error": "Sales records are inconsistent; the report was not calculated.",
  "problems": [{ "settlementId": 9, "orderId": 17, "reason": "VOID_MISMATCH" }], "problemCount": 1 }
```

with HTTP `503`. Up to 20 problems are listed; reasons include `VOID_MISMATCH`,
`DUPLICATE_VOID`, `REFUND_MISMATCH`, `ORDER_TOTAL_MISMATCH`, `LINE_TOTAL_MISMATCH`,
`UNSUPPORTED_CURRENCY`, `INVALID_MONEY`, `ORDER_HAS_NO_ITEMS` and
`UNKNOWN_SETTLEMENT`. Other database failures return `503` "The sales report is
temporarily unavailable."

## Sales manager screen

`/sales/reports` (`frontend/src/pages/SalesReportsPage.jsx`) sits behind the
`SALES_MANAGER` route guard and the sales navigation (Pricing, Returns, Invoices,
Reports). It calls the real API only, with `cache: 'no-store'`.

- From/To date inputs, defaulting to the last 30 days ending today in Istanbul;
  the same range rules are checked in the browser before a request.
- Totals: gross revenue, cancellations, refunds, net revenue, net cost and
  profit/loss (negative values are shown in red), plus the sold and reversed cost
  and the 50% cost assumption in words.
- Daily chart: an SVG with `role="img"` and a text summary, two bars per day (net
  revenue, profit/loss). Negative bars hang below the zero line in a different
  shade, zero is a flat mark, each bar has a title with the exact value, and day
  labels are thinned to about 12. Every value is also in the "Daily figures in TRY"
  table underneath, so nothing depends on colour or on seeing the chart.
- Loading, empty period, retryable error, inconsistent-ledger message, and clear
  401/403 messages. The page is keyed by account id and ignores stale responses.

## Tests

- `backend/test/salesReport.test.js`: kuruş parsing and half-up cost, Istanbul day
  buckets, discounted purchase, cross-day cancellation, partial refund, empty
  period, and every inconsistency reason.
- `backend/test/salesReportRoutes.test.js` (PostgreSQL `*_test`): the ledger is
  created with the real campaign, cancellation, return and refund services; checks
  401/403/no-store, all totals and daily values, Istanbul edges, zero and negative
  days, 400 codes and a tampered void returning 503.
- `frontend/src/pages/SalesReportsPage.test.jsx`: totals and every chart bar against
  the API response, negative and zero bars, validation, empty, retry, inconsistent
  and 403 states. `src/App.sales.test.jsx` covers navigation and the role guard.
- `backend/demo/first-half-acceptance.test.js` compares the screen with the API in
  Chrome as part of the final acceptance.
