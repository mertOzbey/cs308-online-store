# Database setup (SCRUM-69 and SCRUM-70)

## Required field protection (FINAL-01)

Before running the server, CLI, seed or tests, follow the [key setup and offline upgrade guide](../docs/final/01.md).
Keep FIELD_KEYS and EMAIL_INDEX_KEY outside Git and out of frontend builds.
An existing store must be converted offline before use. Never regenerate keys
for an existing store. Do not run old and new application versions together.

## User accounts and authentication (SCRUM-75 through SCRUM-78)

The backend includes User/AuthSession migrations, a validated customer
repository, Argon2id password helpers, revocable database sessions, secure cookie
and origin guards, role/ownership policies, and registration, login, logout,
and current-account endpoints under /api/auth.
See [the authentication contract](docs/auth-contract.md) for exact helper
signatures, field limits, error semantics, team dependencies and delivery order.

After pulling, run the local setup below with PostgreSQL 17 and separate
development/test databases. New direct runtime dependencies are pinned:
argon2 0.45.2 (Argon2id) and cookie 2.0.2 (cookie parsing/serialization).
Both were verified on Node 24.18.0. Argon2 uses a native module; supported
platforms ship prebuilt binaries. If your npm version requires install-script
approval or your platform needs a native build, follow the official package
instructions rather than substituting a weaker hash.

Configure APP_ORIGIN and optional AUTH_ALLOWED_ORIGINS as exact frontend origins.
Production must set NODE_ENV=production and an HTTPS APP_ORIGIN; cookies then
always use Secure. SESSION_TTL_SECONDS defaults to 28800 (8 hours), and
SESSION_COOKIE_NAME defaults to sulina_session. See .env.example.
The normal development frontend proxy preserves the same-origin /api setup.
There are no required JWT, Redis or third-party auth services. SCRUM-96 adds an
optional local Mailpit SMTP service for invoice-email demos; checkout remains
available when it is disabled or unreachable.

The backend suite includes real PostgreSQL schema/uniqueness/session/HTTP
integration tests. TEST_DATABASE_URL must identify an isolated *_test database.
Each new database test file owns and removes a randomly named schema; it never
falls back to the development database. The legacy-catalog upgrade test installs
the original catalog migration before applying the account/session migrations
and verifies the original products survive.

Anonymous GET /api/products and POST /api/cart/validate remain public.
Do not apply authentication to every route while merging the catalog work.

This contribution configures PostgreSQL and Prisma, and defines the Product and
Category models. Express setup (SCRUM-68) and GET Products (SCRUM-71) belong to
other team members.

## Provision staff accounts (SCRUM-54)

Public registration always creates CUSTOMER accounts. Staff provisioning is an
operator-only CLI, not a public API. From `backend/`, use PowerShell:

```powershell
$env:STAFF_ROLE = 'SALES_MANAGER'
$env:STAFF_EMAIL = 'sales@example.test'
npm.cmd run staff:create
Remove-Item Env:STAFF_ROLE, Env:STAFF_EMAIL
```

Repeat with `PRODUCT_MANAGER` or `SUPPORT_AGENT` and a distinct email. The command
generates a random password and displays it once, only after a successful create.
Keep it private. Alternatively supply `STAFF_PASSWORD` securely through the
process environment, then remove that variable; it is never echoed. The shared
password policy requires at least 12 characters and at most 1024 UTF-8 bytes.
Avoid putting actual passwords in command history or committed files.

Repeating the command preserves the existing password and profile. An email
belonging to another role is rejected; this command never promotes customers or
changes existing roles. Concurrent attempts rely on the database's unique email
constraint. Inputs are validated and passwords use the existing Argon2id helper.
Provisioning does not issue a session or send email. No migration/reset is needed.

`npm.cmd run admin:create` remains compatible with `ADMIN_EMAIL` and
`ADMIN_PASSWORD`, including its existing default email, and only provisions
PRODUCT_MANAGER. Never use the default email as a production credential policy.

Backend role authorization reads the current persisted user on every request.
Role changes take effect for existing sessions on the next request. Public
registration cannot select staff roles. Checkout is CUSTOMER-only; catalog
management and deliveries are PRODUCT_MANAGER-only; pricing (`/sales`, see
"Sales pricing API") is SALES_MANAGER-only. Support features are not implemented by this task.

Focused checks (requires the separate configured `*_test` database for integration):

```powershell
node --test test/staffAccounts.test.js test/authRoutes.test.js
node --test --test-concurrency=1 test/staffProvisioningIntegration.test.js test/authorization.test.js test/checkoutRoute.test.js
```

## Run locally

Prerequisites: Node.js 24.11 or newer on the **24.x** release line, npm, and
Docker with Compose. Alternatively, use an existing local PostgreSQL 17 server
with separate `cs308` and `cs308_test` databases and update `.env` accordingly.

Run these commands from `backend/`:

```sh
npm ci
cp .env.example .env
docker compose up -d --wait
npm run db:generate
npm run db:validate
npm run db:deploy
npm run db:seed
npm run db:check
npm test
```

`npm run db:seed` loads the English storefront catalog from
`prisma/store-catalog.json` (14 categories, 10 products each). Run it after
migrations on a new database. On later runs it adds only missing categories
and serial numbers, preserving existing prices, stock and sales counts.

### Refresh product descriptions

The 140 catalog descriptions match `descriptions_sulina_updated.docx` supplied
on 11 December 2026. New databases receive these descriptions through the seed.
To update an existing database, run from `backend/`:

```sh
npm run db:sync-catalog-descriptions -- --dry-run
npm run db:sync-catalog-descriptions -- --apply
```

The default is a read-only preview. The command matches all 140 products by
serial number and checks their names before writing. Missing products or name
mismatches abort the update. Apply replaces only descriptions in one transaction,
preserving all other product fields and order history. Repeating apply skips
descriptions that already match. A database reset is not required.

### Refresh warranty and distributor information

Fresh seeds include the reviewed values. For an existing catalog, run the following
from `backend/` with `DATABASE_URL` set to the target PostgreSQL database.

```sh
npm run db:sync-catalog-metadata -- --dry-run
npm run db:sync-catalog-metadata -- --apply
```

The default is a read-only preview. Both modes validate each research batch against
its seven categories and 70 distinct serials. The JSON report lists proposed field
changes, fields already current, applied field count, missing serials, conflicting
store values and unresolved fields by serial. The research notes and source URLs
for each serial are in `prisma/catalog-metadata/batch-a.json` and `batch-b.json`.
A null research field is skipped. Apply fills only the original `Not specified`
placeholder on an existing product. Review conflicts and missing serials individually.
A second run skips current values. All writes share a serializable transaction.
If an error or concurrent write aborts it, run the preview again before retrying.
Prices, stock, sales, product IDs and order history are preserved.

The Compose service binds PostgreSQL to `127.0.0.1:5432`. The example password
is for local development only. Keep real credentials in `.env`, which is already
ignored by Git. No shared or hosted database credentials were provided.

`db:deploy` applies the committed migration. To develop a later schema change,
use `npm run db:migrate -- --name describe_change`, inspect the SQL, and commit
the new migration. Regenerate the client after schema changes. Do not edit an
already shared/applied migration, use `db push` instead of migration history, or
reset a teammate's database.

`docker compose stop` preserves local data. The test database creation script
runs only when a new Compose volume is initialized. For an existing volume,
create the test database once with:

```sh
docker compose exec db psql -U cs308 -d cs308 -c 'CREATE DATABASE cs308_test;'
```

## How the pieces fit

1. `.env` supplies the database URL; `prisma.config.js` configures the Prisma CLI.
2. `prisma/schema.prisma` describes the models and their relationships.
3. `prisma/migrations/` holds the SQL applied to PostgreSQL.
4. `npm run db:generate` creates a client in `generated/prisma/` (ignored by Git).
5. `src/db.js` uses Prisma's PostgreSQL adapter and exports one shared client.

Prisma CLI, client, and PostgreSQL adapter are pinned to **7.10.1**. Avoid mixing
Prisma 6 tutorials/configuration with this setup. The recommended Prisma 7 client
generator emits TypeScript; Node 24 runs the generated files with native type
stripping, so the handwritten backend modules remain ordinary ESM JavaScript.

For the teammates implementing Express and GET Products, import the shared
client from their backend module:

```js
import { prisma } from './db.js'; // example from another file in src/

const products = await prisma.product.findMany({
  include: { category: true },
  orderBy: { id: 'asc' },
});
```

This is a database query example, not an HTTP endpoint. Reuse the client instead
of creating one per request. The server owner should call `prisma.$disconnect()`
when the process shuts down, not after every request. Prisma Decimal values
serialize as strings; agree on the API response with the frontend owner and do
not silently convert money to floating point.

## Models and requirements

Course Project, page 2, requirement 9 specifies the minimum product properties:

| Requirement | Field | Storage |
| --- | --- | --- |
| ID | `id` | Auto-incrementing integer primary key |
| Name | `name` | Required text |
| Model | `model` | Required text |
| Serial number | `serialNumber` | Required unique text |
| Description | `description` | Required text |
| Quantity in stock | `stockQuantity` | Integer, default 0, nonnegative |
| Price | `price` | `DECIMAL(12,2)`, nonnegative |
| Warranty status | `warrantyStatus` | Required text |
| Distributor information | `distributorInformation` | Required text |

`Category` has an ID, unique name, optional description, and a collection of
products. Both models record creation and update timestamps. A required
`Product.categoryId` foreign key enforces one category per product; an index
supports category lookups. Deleting a category with products is restricted.

The SQL migration also contains nonnegative price/stock and nonblank required
text CHECK constraints. Prisma cannot represent CHECK constraints in its schema
language, so preserve those SQL rules in future migrations. Out-of-stock products
remain stored and queryable (Course Project, pages 1-2, requirement 7).

Review these business assumptions with the team before merging:

- `serialNumber` identifies a catalog product, not each physical unit in stock.
  Per-unit serial tracking would need another model.
- Each product belongs to one category. Category names and serial numbers have
  PostgreSQL's default case-sensitive uniqueness.
- Warranty and distributor information are text until the team defines a more
  detailed policy. One store currency is assumed; no currency conversion is added.
- The team has not supplied a detailed acceptance description on the two Jira
  cards. These choices implement the course minimum and remain reviewable.

## Product search and sorting API (SCRUM-79, SCRUM-81)

`GET /api/products` accepts optional query parameters. Without any of them it
returns the whole catalog ordered by `id`, exactly as before.

| Parameter | Example | Meaning |
| --- | --- | --- |
| `q` | `?q=lipstick` | Keyword, case-insensitive, matched against `name`, `model` and `description`. Trimmed; at most 100 characters. `%` and `_` are matched literally. |
| `category` | `?category=3` | Only products in that category id. |
| `sort` | `?sort=price_asc` | `price_asc`, `price_desc` or `popularity` (best sellers first). Ties are broken by `id`. |

Parameters combine: `/api/products?q=serum&category=2&sort=price_desc`.
Invalid values (non-numeric category, unknown sort, a repeated parameter, a
search over 100 characters) answer `400` with `{ "error": "..." }` instead of
returning the full catalog.

`GET /api/categories` returns `[{ id, name }]` sorted by name, so the frontend can
list every category in its filter.

Popularity uses the new `Product.salesCount` column (migration
`20261120120000_add_product_sales_count`, default 0, nonnegative). Nothing
increments it yet: whoever implements order placement should add the ordered
quantity to `salesCount` in the same transaction that decreases `stockQuantity`.
Until then all products tie and `popularity` falls back to `id` order.

The parsing and validation live in `src/productQuery.js`. The HTTP tests in
`test/products.test.js`, `test/productSort.test.js` and `test/categories.test.js`
use a fake Prisma client, so they do not need PostgreSQL.

## Ratings and comments API (SCRUM-97)

Implemented in `src/reviewRoutes.js`. Submissions use the existing session cookie
(`requireAuth`, CUSTOMER role only) and the SCRUM-94 `canReviewProduct` query, in the
same transaction as the writes. The customer always comes from the session; a
`customerId` or any other unknown field in the body is rejected with 400.

| Method and path | Body | Result |
| --- | --- | --- |
| `POST /api/products/:productId/reviews` | `{ "rating": 4, "comment": "..." }`, either or both | 201 if a comment was created, otherwise 200 |
| `POST /api/products/:productId/ratings` | `{ "rating": 4 }` | 200 |
| `POST /api/products/:productId/comments` | `{ "comment": "..." }` | 201 |
| `GET /api/products/:productId` | | Product with category and `ratingSummary` |
| `GET /api/products/:productId/comments` | | Approved comments only: `[{ id, text, createdAt }]` |

Submission responses are `{ productId, rating, comment: { id, status } | null,
ratingSummary: { average, count } }`. The comment text is not echoed back.

Rules: `rating` is an integer from 1 to 5 (strings, decimals, `null` and booleans are
400). `comment` is trimmed text of 1 to 2000 characters and is always stored as
`pending`. Products the customer has not received (`processing`, `in-transit`) or
that only another customer received answer 403. Unknown products answer 404.
`ratingSummary.average` is computed from the current Rating rows on every read,
rounded to two decimals, and is `null` when `count` is 0, so a new rating changes it
immediately while the comment stays hidden until SCRUM-101 approves it.

Contract notes recorded while integrating with SCRUM-94 and the existing API:

- `Rating` is unique per customer and product, so a second rating replaces the
  first (upsert); the average counts each customer once. `Comment` has no such key,
  so each comment submission adds a new pending comment.
- Eligibility is per product: any delivered order of that product owned by the
  session's customer allows a rating and comments.
- There was no single-product endpoint before. `GET /api/products/:productId` is new
  for the SCRUM-104 product page. `GET /api/products` is unchanged, because
  `test/cart.test.js` pins its response shape; it has no rating summary.
- Public comments expose no author data. SCRUM-104 should agree a display name
  with the team before adding one.

`test/reviewInput.test.js` covers validation without a database.
`test/reviewRoutes.test.js` runs against PostgreSQL through real registration,
login, an approved checkout order and delivery status changes.

## Comment moderation API (SCRUM-101)

Implemented in `src/moderationRoutes.js` and mounted at `/api/moderation`. Every route
runs `requireAuth` and then `requireRoles('PRODUCT_MANAGER')` on the server, so
customers, sales managers and support agents get 403 and anonymous requests get 401.
Responses are sent with `Cache-Control: no-store`.

| Method and path | Result |
| --- | --- |
| `GET /api/moderation/comments` | Pending comments, oldest first: `[{ id, text, status, createdAt, product: { id, name, model } }]` |
| `POST /api/moderation/comments/:commentId/approve` | 200 with the comment, now `approved` |
| `POST /api/moderation/comments/:commentId/reject` | 200 with the comment, now `rejected` |

A decision is stored in `Comment.status` and is final: only a `pending` comment can be
decided, so a second decision answers 409 (`Comment is already approved.`). The update
is conditional on `status = 'pending'`, so two managers deciding at once produce one
decision. Unknown or malformed ids answer 404. POST requests need a trusted `Origin`,
like the other cookie-authenticated writes.

The manager queue and the public list are separate queries: the queue reads
`status = 'pending'` here, and `GET /api/products/:productId/comments` (SCRUM-97)
reads `status = 'approved'`. Moderation only changes `Comment.status`, so ratings and
`ratingSummary` stay the same.

Contract notes recorded while integrating with SCRUM-94 and SCRUM-97:

- `Comment` has no moderator or decision-time columns. The decision is persisted as
  the status, and `updatedAt` records when it changed. Who decided is not stored;
  adding it would need a migration (for example `moderatedById`, `moderatedAt`).
- There is no API that creates staff accounts: registration always creates customers.
  Product managers are assigned the role in the database, as the tests do.
- The queue shows product id, name and model with the comment text. It does not
  include customer data, which the card does not ask for.

`test/moderationRoutes.test.js` runs against PostgreSQL with real sessions, comments
created through the SCRUM-97 endpoint and every role.

## Sales pricing API (SCRUM-37)

Implemented in `src/catalogAdminRoutes.js` under `/api/admin/catalog`. Both routes
run `requireAuth` (session plus trusted `Origin` for writes) and then
`requireRoles('SALES_MANAGER')`. Anonymous requests get 401; customers, product
managers and support agents get 403. Responses are sent with `Cache-Control: no-store`.

| Method and path | Result |
| --- | --- |
| `GET /api/admin/catalog/pricing` | `listed` and `awaiting_price` products, awaiting first: `[{ id, name, model, serialNumber, price, stockQuantity, listingState, category: { name } }]` |
| `PUT /api/admin/catalog/products/:id/price` | Body `{ "price": "149.90", "previousPrice": "0.00" }`; 200 with the updated product |
| `GET /api/admin/catalog/discounts` | Recent campaigns (campaign DTO array) |
| `POST /api/admin/catalog/discounts` | Body `{ "idempotencyKey": "<uuid>", "rate": "25", "products": [{ "productId": 1, "previousPrice": "100.00" }] }`; `201` or replay `200` |
| `POST /api/admin/catalog/discounts/:id/end` | Ends an active campaign; returns the campaign DTO |

- `price` is a positive TRY string with at most 10 integer digits and two decimals
  (`Decimal(12,2)`). Numbers, zero, negatives, exponents, commas, spaces and extra
  body keys answer 400. Amounts stay strings end to end; no floating point is used.
- `previousPrice` is the price the editor saw (`"0.00"` for a product awaiting its
  first price). The update is conditional on it, so a stale or concurrent edit answers
  409 `PRICE_CONFLICT` with the current product instead of overwriting it.
- The first valid price moves `awaiting_price` to `listed`, so the storefront,
  cart validation and checkout immediately use it. A `removed` product answers 409
  `PRODUCT_REMOVED` and is never republished. Unknown ids answer 404.
- Only `price` and `listingState` change. Stock, sales count, category and other
  fields are untouched. Orders keep `OrderItem.unitPrice` and invoices are built from
  that snapshot, so past orders and PDFs keep the price that was paid.
- Sales managers cannot list the product manager inventory, create or remove
  products, change stock or manage categories; those routes stay PRODUCT_MANAGER-only.
  Discounts, revenue reports and refunds are not part of this endpoint.

`test/salesPricingRoutes.test.js` runs against PostgreSQL with every role, invalid
input, removed products, concurrent edits, checkout and invoice snapshots.

## Sales invoice API (SCRUM-40)

Implemented in `src/salesInvoiceRoutes.js` under `/api/sales/invoices`, SALES_MANAGER
only (401 for guests, 403 for other roles, `Cache-Control: no-store`):

- `GET /api/sales/invoices?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=25` lists every
  customer's invoices for inclusive Europe/Istanbul days, newest first.
- `GET /api/sales/invoices/:invoiceNumber` returns the purchase-snapshot invoice.
- `GET /api/sales/invoices/:invoiceNumber/pdf` renders that invoice as a PDF.

The day-to-UTC conversion is the reusable `src/localDateRange.js`. The full contract,
limits and error codes are in [`docs/scrum-40-sales-invoices.md`](../docs/scrum-40-sales-invoices.md).

## Invoice email demo (SCRUM-96)

Invoice mail is a post-checkout side effect. The order, item snapshots, stock
decrement and sales-count increment commit first. The backend then renders the
SCRUM-93 PDF from that persisted order and sends it to the purchase-time
`Order.customerEmail`. An SMTP failure records a failed delivery but does not
delete or roll back the order. Retrying the same checkout key or calling
`POST /api/invoices/:invoiceNumber/email` uses the same order and stable invoice
number; a successful delivery is not sent twice.

Use `SMTP_MODE=test` for the local Mailpit inbox or `SMTP_MODE=smtp`
for authenticated real delivery. Test mode accepts only local Mailpit hosts.
Real mode uses verified TLS on port 465 or STARTTLS on port 587.

For Gmail, enable two-step verification and create a Google app password.
Use a dedicated store mailbox. Put the following values only in the ignored
`backend/.env`, replacing its existing SMTP entries:

```dotenv
SMTP_MODE="smtp"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT="465"
SMTP_FROM="Sulina <your-store@gmail.com>"
SMTP_USER="your-store@gmail.com"
SMTP_PASS="your-app-password"
```

Run `npm run mail:verify` from `backend/` to check connectivity and
authentication without sending mail. Restart the backend after configuration.
Complete an approved purchase using an account with a real recipient address,
then check its inbox and spam folder for the matching PDF. The recipient is
loaded from the saved order, never supplied by the checkout client.
SMTP acceptance does not guarantee inbox delivery.

Keep credentials out of commits, screenshots and chat. For another team
member's local installation, configure their own sender or distribute team
credentials through a private channel. Gmail application passwords:
https://support.google.com/accounts/answer/185833

For local demo delivery, keep the example test SMTP settings.

Copy `.env.example` to `.env`, then start PostgreSQL and Mailpit:

```sh
docker compose up -d --wait db mailpit
npm run db:deploy
npm start
```

Open `http://localhost:8025` to inspect the demo mailbox. Complete an approved
checkout, open its message and download the attached `INV-....pdf`. The PDF
invoice number and total must equal the checkout/order-history values. To demo a
failure, stop Mailpit before checkout (`docker compose stop mailpit`): the order
remains under `GET /api/orders`. Start Mailpit and repeat the same idempotent
checkout request or use the authenticated retry endpoint; stock and order count
do not change.

Environment variables:

| Variable | Demo value | Purpose |
| --- | --- | --- |
| `SMTP_MODE` | `test` | Local capture mode; use `smtp` for real delivery. |
| `SMTP_HOST` | `127.0.0.1` | Local Mailpit SMTP host (`mailpit` inside Compose). |
| `SMTP_PORT` | `1025` | Mailpit SMTP port. |
| `SMTP_FROM` | `Sulina Demo <no-reply@sulina.test>` | Sender shown in the captured message. |

The dependency schema had no email/outbox model. SCRUM-96 adds the one-to-one
`InvoiceEmailDelivery` record keyed by `Order.id`, with a stable message ID,
attempt count and sent/failed status. It deliberately stores neither card data
nor raw SMTP errors. The existing `Order.invoiceNumber`, customer snapshot and
invoice API remain the source of truth; no second invoice record is introduced.

## Tests

`npm test` requires `TEST_DATABASE_URL` pointing at a dedicated database whose
name ends in `_test`. It never falls back to `DATABASE_URL`. Tests create a
randomly named schema, deploy the real migration into it, and remove only that
schema at the end. The test account needs schema creation privileges there.

The 16 integration tests cover connectivity, all required product properties,
category relationships, foreign keys, restricted deletion, unique identifiers,
default/zero stock, exact decimal prices, rejected negative values and blank
names, free products, and reapplying migrations without losing records.
Missing database configuration fails the suite rather than skipping it.

## References and contribution review

- Course Project, pages 2 and 6-7: product fields, responsible AI use and grading.
- [Prisma 7 configuration](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference)
- [Generating Prisma Client](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/generating-prisma-client)
- [One-to-many relationships](https://www.prisma.io/docs/orm/v7/prisma-schema/data-model/relations/one-to-many-relations)

Prepared with AI assistance. Bedirhan must review and understand the code and
design decisions before submission/demo. Passing automated tests does not
replace that review. No Jira card is marked Done by this contribution.


## Academic demo metadata provenance

The project owner approved the explicitly fictional Sulina policy documented in
[docs/catalog-demo-policy.md](../docs/catalog-demo-policy.md). The current
140-product seed contains 10 source-backed metadata fields and 270 values visibly
prefixed DEMO. They do not claim real manufacturer warranty or brand authorization.

Existing stores use the same metadata dry-run/apply command documented above;
the seed remains insert-only. The command preserves manual conflicts and all
non-metadata fields. Its unresolved list concerns unpopulated display fields;
researchUnresolved separately preserves the original real-source gaps, and
provenance reports verified/demo/unresolved field counts. Research nulls never
become verified values just because a demo policy supplies display data.
