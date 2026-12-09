# SCRUM-105 progress demo regression

Run from the repository root with Node 24, PostgreSQL 17 and an installed Google Chrome.
Set `DEMO_BROWSER_CHANNEL=msedge` to use an installed Microsoft Edge instead.
The test builds the current frontend and serves it alongside the real Express API on
an ephemeral loopback port. Each run creates and migrates a fresh schema in
`TEST_DATABASE_URL` (a dedicated database ending in `_test`) and drops it on exit.

For a fresh checkout, install dependencies and start the project database:

```sh
npm --prefix frontend ci
npm --prefix backend ci
docker compose -f backend/compose.yaml up -d --wait db
```

Set `DATABASE_URL` and `TEST_DATABASE_URL` in the shell or in `backend/.env`
using the development settings in `backend/.env.example`. A local PostgreSQL
server with a dedicated test database also works. Generate the client, then run:

```sh
npm --prefix backend run db:generate
npm --prefix frontend test
npm --prefix backend test
npm --prefix backend run demo:regression
```

The last command also runs the frontend production build. The harness starts
its own in-memory SMTP inbox using the application's real test SMTP configuration.
It parses the delivered MIME attachment and reads the invoice number, product
and total from its PDF. It needs no mail credentials, shared inbox or external recipient.

## What a passing run verifies

1. A guest adds the lamp, reloads the cart, signs in and resumes checkout. A decline
   preserves the cart and stock and produces zero orders and emails.
2. Approval creates the buyer's order, reduces stock, increments sales, clears
   the cart and opens the matching invoice. The registered buyer receives its PDF.
3. The manager advances that order from processing through in-transit to delivered.
   The same buyer's actual /orders screen shows each status. The dedicated
   order-history.test.js also checks dates, totals, PDF access, mobile layout and
   account switching against the real API and database.
4. The delivered buyer rates the lamp and comments. Four stars appear immediately.
   The public comments API stays empty until the manager approves the comment.
   The published text then appears on the product page with the same rating.
5. Two different customer sessions submit real HTTP checkouts concurrently for
   a separate single-unit product. Exactly one returns 201 and the other returns
   409 STOCK_CONFLICT. The database contains one purchase of that product,
   stock is zero, sales count is one, and the mailbox contains two invoices overall.

## Run record

On 2026-12-02 the frontend suite passed 117/117 and the backend suite passed
197/197 on base revision `859b59f`. The first browser run stopped at guest cart
setup before an order existed (`orderId: null`): Express could not serve the
SPA entry point from a hidden workspace path. Serving it relative to the build
root fixed the harness. The fresh run passed with order 1 and race winner 2.

Every run prints its Git HEAD, step, purchase order ID and race winner order ID.
A failure exits nonzero and includes the assertion or browser error as its cause.
IDs apply only to that run's disposable schema. Test a clean commit to make the
printed revision sufficient to reproduce the result.

## Current integrated rehearsal

See [rehearsal.md](rehearsal.md) for the SCRUM-117 run, metadata gaps and course
evidence. The current purchase scenario also covers category filtering,
name/description search, price/popularity sorting, out-of-stock restrictions and
the nine product fields. Fictional fixture metadata does not resolve real-catalog
research gaps.

Ordinary tests use isolated SMTP only. An explicitly opted-in real-mail command
is documented in rehearsal.md and is outside automatic test discovery.
