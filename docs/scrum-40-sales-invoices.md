# SCRUM-40: sales invoice API

Sales managers can list every customer's invoices for a date range, open one
invoice and download or print its PDF. The API is described first; the
`/sales/invoices` screen that uses it is described in "Sales manager screen".

## Dependencies

- SCRUM-54 (PR #47): the `SALES_MANAGER` role, `requireRoles` and `npm run staff:create`.
- SCRUM-37 (PR #49): the `/sales` area that the frontend will extend.
- CS308-PLAN-02 (PR #51) was merged before this work started.

No new role system, invoice format or PDF layout was added. The routes reuse
`createInvoiceData`, `invoiceOrderInclude` and `renderInvoicePdf`, so the sales view,
the customer invoice and the emailed PDF always show the same values.

## Access

All routes are under `/api/sales/invoices` (`backend/src/salesInvoiceRoutes.js`). Each
request runs `requireAuth` (server session; trusted `Origin` for unsafe methods) and
then `requireRoles('SALES_MANAGER')`.

| Caller | Result |
| --- | --- |
| No session | `401 {"error":"Authentication required."}` |
| CUSTOMER, PRODUCT_MANAGER, SUPPORT_AGENT | `403 {"error":"Access is not permitted."}` |
| SALES_MANAGER | `200` |

Every response, including errors, has `Cache-Control: no-store`.

Existing routes keep their rules: `GET /api/invoices/:invoiceNumber` stays limited to
the customer who owns the order (other accounts, including sales managers, get 404),
and `GET /api/admin/catalog/invoices/:id` stays PRODUCT_MANAGER-only.

## Date range

`from` and `to` are calendar days (`YYYY-MM-DD`) in **Europe/Istanbul**. Both are
required and both days are included.

- `from` starts at local midnight. `to` ends at the next local midnight, which is
  **excluded**. In UTC: `purchasedAt >= start AND purchasedAt < end`.
- Example: `from=2026-12-01&to=2026-12-02` selects
  `2026-11-30T21:00:00.000Z <= purchasedAt < 2026-12-02T21:00:00.000Z`.
- Only real calendar dates from 2000 to 2100 are accepted (`2026-02-30` and
  `2026-1-05` are rejected; `2028-02-29` is accepted).
- `from` must be on or before `to`. A range can cover at most **366 days**.
- The zone's real rules are used for each day, not a fixed `+03:00`.

The conversion lives in `backend/src/localDateRange.js`
(`parseLocalDateRange`, `parseLocalDate`, `zonedStartOfDay`). Reuse it for the revenue
and profit report so both features agree on what "a day" means.

## `GET /api/sales/invoices?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=25`

| Parameter | Rule | Default |
| --- | --- | --- |
| `from`, `to` | Required, see "Date range" | none |
| `page` | Whole number 1–10000 | `1` |
| `limit` | Whole number 1–100 | `25` |

Results are newest first: `purchasedAt DESC`, then `id DESC` so invoices with the same
time keep a stable order and pages never repeat or skip one. `total` and the page are
read in one `RepeatableRead` transaction. A page after the last one returns an empty
`invoices` array.

```json
{
  "from": "2026-12-01",
  "to": "2026-12-02",
  "timeZone": "Europe/Istanbul",
  "page": 1,
  "limit": 25,
  "total": 3,
  "totalPages": 1,
  "invoices": [
    {
      "invoiceNumber": "INV-6f1c…",
      "orderId": 42,
      "purchasedAt": "2026-12-02T20:59:59.999Z",
      "status": "in-transit",
      "currency": "TRY",
      "total": "31.50",
      "itemCount": 1,
      "customer": { "name": "Bob", "email": "bob@example.test" }
    }
  ]
}
```

`purchasedAt` is a UTC ISO string; show it in Europe/Istanbul on screen. `status` is
the order's current status (`processing`, `in-transit`, `delivered`, `cancelled`).
Cancelled orders are listed because their invoice was issued; reports decide whether
to count them. Money is a two-decimal string; never convert it with `Number` for sums.

## `GET /api/sales/invoices/:invoiceNumber`

Returns the same invoice DTO as the customer invoice, without the internal
`customerId`, plus the current `status`:

```json
{
  "invoiceNumber": "INV-6f1c…",
  "orderId": 42,
  "purchasedAt": "2025-09-15T07:30:00.000Z",
  "currency": "TRY",
  "customer": { "name": "Bob", "email": "bob@example.test", "deliveryAddress": "Bob Home Street 40" },
  "items": [
    { "productId": 7, "name": "Lamp", "quantity": 2, "unitPrice": "10.50", "lineTotal": "21.00" }
  ],
  "total": "21.00",
  "status": "processing"
}
```

## `GET /api/sales/invoices/:invoiceNumber/pdf`

Renders the PDF from the stored order snapshot on every request; nothing is cached
or written to disk.

- `Content-Type: application/pdf`
- `Content-Disposition: inline; filename="sulina-invoice-<invoiceNumber>.pdf"`

`inline` lets the browser preview and print it; saving uses the filename.

## Data rules

- Everything comes from the immutable `Order` / `OrderItem` purchase snapshots. A later
  product rename or price change does not change an old invoice.
- Customer data is limited to what the invoice prints: name, email and the delivery
  address saved at purchase (delivery address only on the detail and PDF). Tax ID,
  current home address, account id, password data and session data are never sent.

## Errors

| Status | When | Body |
| --- | --- | --- |
| 400 | Missing, malformed or impossible date; `from` after `to`; range over 366 days; bad `page` or `limit` | `{"code": "...", "error": "..."}` |
| 401 / 403 | See "Access" | `{"error": "..."}` |
| 404 | Unknown invoice number, or one that is not `A–Z a–z 0–9 -` up to 100 characters | `{"error":"Invoice not found."}` |
| 503 | Database unavailable or a stored snapshot is invalid | `{"error":"Invoice information is temporarily unavailable."}` |

`code` is one of `DATE_REQUIRED`, `DATE_INVALID`, `DATE_RANGE_ORDER`,
`DATE_RANGE_TOO_LONG`, `PAGE_INVALID`. Repeating a parameter
(`?from=a&from=b`) is rejected.

## Database change

Migration `20261221180000_order_purchase_time_index` only adds
`Order_purchasedAt_id_idx` on `Order("purchasedAt" DESC, "id" DESC)` for the
date-range query. No table, column, constraint or existing index changes; existing
orders and invoices are untouched. Apply it with `npm run db:deploy`; do not reset
the development database.

## Sales manager screen

`/sales/invoices` (`frontend/src/pages/SalesInvoicesPage.jsx`) is wrapped in the
`SALES_MANAGER` route guard and linked from the sales navigation next to Pricing and
Returns. Other roles are sent away before any request is made; the API still
enforces the role on every call.

- **Filters:** From and To are date inputs for Istanbul calendar days, both
  included. The screen opens on the last 30 days ending today in Istanbul.
  Before calling the API it checks the same rules as the server (real dates,
  From on or before To, at most 366 days) and shows an inline error.
- **List:** 25, 50 or 100 per page with the server's `total` and `totalPages`;
  Previous/Next page buttons. Times are shown in Istanbul time. Rows show the
  purchase-time customer name and email, item count, total and current status.
- **Invoice:** selecting an invoice number opens the purchase snapshot: billed-to
  name, email and delivery address, order number, purchase time, status, each item
  at its purchase-time unit price, line totals and the total.
- **PDF and print:** "Open PDF" opens the server-rendered PDF in a new tab,
  "Download PDF" saves `sulina-invoice-<invoiceNumber>.pdf`, and "Print invoice"
  prints only the opened invoice (filters, list and navigation are hidden by a
  print stylesheet).
- **States:** loading, empty period, retryable error ("Try again"), and clear
  messages for an ended session (401) or a missing role (403).
- **No cache and account switch:** every request uses `cache: 'no-store'` and the
  session cookie. The page is keyed by the account id, so signing in as someone
  else starts it from scratch; a stale response from an earlier filter is ignored.

Tests: `src/pages/SalesInvoicesPage.test.jsx` (requests, validation, paging,
detail, PDF links, print, empty/error/403), `src/utils/salesDates.test.js`
(Istanbul today, range rules, day lists), `src/App.sales.test.jsx` (navigation and
role guard) and the browser test `backend/demo/sales-invoices.test.js`.

## Try it

Create a sales manager once (from `backend/`; keep the password private):

```sh
STAFF_ROLE=SALES_MANAGER STAFF_EMAIL=sales@example.test npm run staff:create
```

Sign in as that account at `http://localhost:5173` and choose **Invoices** in the
sales navigation. The raw API is reachable through the same dev server, for example
`/api/sales/invoices?from=2026-12-01&to=2026-12-31`, which proxies `/api` with the
session cookie.

## Tests

```sh
cd backend
node --test test/localDateRange.test.js
node --test --test-concurrency=1 test/salesInvoiceRoutes.test.js
npm test
```

`localDateRange.test.js` covers Istanbul midnights, the exclusive end, month, year and
leap-day boundaries, historical offsets, invalid dates and the range limit.
`salesInvoiceRoutes.test.js` runs on a dedicated PostgreSQL `*_test` schema with real
sessions: role and guest rejection, unchanged customer and product-manager access,
boundary instants one millisecond apart, stable paging, validation codes, safe
customer fields, purchase-snapshot detail and PDF text, 404s and the new index.

`demo/sales-invoices.test.js` (run by `npm run demo:regression`) drives Chrome against
PostgreSQL: two customers' invoices at the Istanbul day boundaries, 27 invoices over
two pages, the opened snapshot after a later price change, PDF download headers and
bytes, print, and 401/403 for a guest, a customer, a product manager and a support
agent.
