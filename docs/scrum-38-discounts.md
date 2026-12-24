# SCRUM-38 discount campaigns

The durable campaign model and domain service live in `backend/src/campaignService.js`.
Sales managers call the HTTP API below; successful applies enqueue favorite-customer
digests through `applyCampaignWithNotifications` (see
[SCRUM-39 notifications](scrum-39-45-notifications.md)).

## HTTP API (SALES_MANAGER, trusted Origin, `Cache-Control: no-store`)

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| `POST` | `/api/admin/catalog/discounts` | `{ idempotencyKey, rate, products:[{ productId, previousPrice }] }` | `201` on first apply, `200` on replay; campaign DTO |
| `GET` | `/api/admin/catalog/discounts` | | Up to 50 campaigns, newest first |
| `POST` | `/api/admin/catalog/discounts/:id/end` | empty JSON object optional | Ended campaign DTO |

`CampaignError` codes map to HTTP as documented in the errors table below. While a
product is in an active campaign, `PUT /api/admin/catalog/products/:id/price` answers
`409` with `PRODUCT_IN_ACTIVE_CAMPAIGN`.

## Storefront DTO

Listed products in `GET /api/products` and `GET /api/products/:id` may include:

```json
"discount": { "originalPrice": "100.00", "rate": "25.00" }
```

`price` is always the amount checkout charges. Recipient emails and outbox payloads
are never exposed on public routes. `POST /api/cart/validate` adds `unitPrice` per
listed line so clients can refresh stale cart prices.

## Model

Migration `20261221120000_discount_campaigns` is additive.

`Campaign`

| Field | Type | Notes |
| --- | --- | --- |
| `id` | integer | Primary key. |
| `idempotencyKey` | UUID, unique | Supplied by the caller. Stored lowercase. |
| `rate` | `Decimal(5,2)` | Percentage, database check `1 <= rate <= 99.99`. |
| `state` | `active` or `ended` | Database check: `ended` exactly when `endedAt` is set. |
| `createdAt`, `updatedAt`, `endedAt` | `timestamptz(3)` | `createdAt` is the start time. |

`CampaignItem` (primary key `campaignId, productId`)

| Field | Type | Notes |
| --- | --- | --- |
| `basePrice` | `Decimal(12,2)` | The live price the manager confirmed when applying. |
| `discountedPrice` | `Decimal(12,2)` | Database check: `0 < discountedPrice < basePrice`. |
| `endedAt` | `timestamptz(3)` or NULL | NULL while the campaign is active. |
| `restored` | boolean or NULL | NULL while active. `true` when the end restored `basePrice`, `false` when the price had changed and was kept. |

A partial unique index `CampaignItem_active_product_key` on `productId WHERE
"endedAt" IS NULL` allows at most one active item per product, so discounts never
compound. Prisma cannot express partial indexes, so it exists only in the
migration. Do not drop it in later migrations.

`Product.price` remains the only price checkout charges. Applying a campaign
writes the discounted price there and ending it writes the base price back.
Orders copy `Product.price` into `OrderItem.unitPrice` at purchase time, so past
orders and invoices never change when a campaign starts or ends.

## Service

```js
import { applyCampaign, endCampaign, CampaignError } from './src/campaignService.js';

const campaign = await applyCampaign(db, {
  idempotencyKey: '6f1b2c4e-8d0a-4c1e-9b7a-3f5d2e1c0a9b',
  rate: '25',
  products: [{ productId: 12, previousPrice: '100.00' }],
}, { afterApply });

const ended = await endCampaign(db, { campaignId: campaign.id });
```

The caller must authenticate a `SALES_MANAGER` with a trusted Origin before
calling. `previousPrice` is only accepted when it equals the live database price,
so a client cannot choose the base price. Extra fields are rejected.

### Apply input

| Field | Rule |
| --- | --- |
| `idempotencyKey` | UUID string. |
| `rate` | String, 1 to 99.99 with at most two decimals (`"25"`, `"12.5"`, `"99.99"`). `"0"` and `"100"` are rejected. Stopping a discount is `endCampaign`, never rate 0. |
| `products` | 1 to 100 entries with unique positive integer `productId`. |
| `products[].previousPrice` | The positive TRY string the manager saw, at most two decimals. It must equal the live `Product.price`. |

### Price calculation

All arithmetic uses BigInt kuruş and basis points (`src/campaignPricing.js`):

```
discounted = round_half_up(basePrice × (100 − rate) / 100)   // to 0.01 TRY
```

Examples: 100.00 at 25% gives 75.00. 19.99 at 33.33% gives 13.33. 0.03 at 50%
gives 0.02. A rate that would round a price to 0.00 is rejected with
`DISCOUNT_ROUNDS_TO_ZERO`. A rate that would leave the price unchanged (for
example 0.05 at 10%) is rejected with `DISCOUNT_HAS_NO_EFFECT`.

### Transaction

At Read Committed, in one transaction:

1. If a campaign with this key exists, compare the payload (rate and every
   product ID with its base price, order-independent). An equal payload returns
   the stored campaign without writing. A different one throws
   `IDEMPOTENCY_CONFLICT`.
2. In ascending product ID order (the checkout lock order), conditionally update
   each product to the discounted price only if it is `listed`, its price still
   equals `previousPrice` and it has no active campaign item. Listed products
   with zero stock are allowed. Stock, sales count, category and listing state
   are never written.
3. If any product does not match, the whole transaction rolls back and the
   service throws the specific error below.
4. Insert the campaign and its items, then call `afterApply(tx, campaign)`.
5. If a concurrent request with the same key committed first, the losing request
   returns that stored campaign instead of an error.

### End

`endCampaign(db, { campaignId })` conditionally moves an `active` campaign to
`ended`. For each item it writes `basePrice` back only if `Product.price` still
equals `discountedPrice`, and records `restored`. A price changed by someone else
during the campaign is kept. Ending again, or concurrently, returns the same
stored campaign without writing. After ending, the products may join a new
campaign starting from their current price.

### Campaign DTO

Both functions return this JSON-safe shape. The first call and every replay
return the same value. Amounts and the rate are two-place decimal strings, times
are UTC ISO strings and items are sorted by product ID.

```json
{
  "id": 7,
  "idempotencyKey": "6f1b2c4e-8d0a-4c1e-9b7a-3f5d2e1c0a9b",
  "rate": "25.00",
  "state": "active",
  "createdAt": "2026-12-21T17:30:00.000Z",
  "endedAt": null,
  "items": [
    { "productId": 12, "basePrice": "100.00", "discountedPrice": "75.00", "restored": null }
  ]
}
```

### Errors

`CampaignError` has a `code` and, where relevant, `productId`, `campaignId` or
`currentPrice`. The suggested HTTP status is for the future endpoint.

| Code | Suggested status | Meaning |
| --- | --- | --- |
| `INVALID_CAMPAIGN` | 400 | Malformed key, products, IDs, prices or extra fields. No transaction starts. |
| `INVALID_RATE` | 400 | Rate outside 1 to 99.99 or malformed. |
| `DISCOUNT_ROUNDS_TO_ZERO` | 400 | The rate would make `productId` free. |
| `DISCOUNT_HAS_NO_EFFECT` | 400 | The rate would not lower the price of `productId`. |
| `PRODUCT_NOT_FOUND` | 404 | `productId` does not exist. |
| `PRODUCT_NOT_DISCOUNTABLE` | 409 | `productId` is `removed` or `awaiting_price`. |
| `PRODUCT_IN_ACTIVE_CAMPAIGN` | 409 | `productId` is already in active `campaignId`. |
| `STALE_PRICE` | 409 | `previousPrice` differs from the live `currentPrice`. |
| `IDEMPOTENCY_CONFLICT` | 409 | The key was used with a different payload. |
| `CAMPAIGN_NOT_FOUND` | 404 | No campaign with this ID. |

Database errors propagate. Never report success from a uniqueness error alone.

## Transaction hook for notifications

`afterApply(tx, campaign)` is the integration point for the discount
notification change:

- It runs exactly once, inside the transaction that creates the campaign, after
  the product prices and campaign rows are written. `tx` is the Prisma
  transaction client, so outbox rows inserted with it commit or roll back with
  the campaign.
- `campaign` is the DTO above. Each item has `productId`, `basePrice` (old price)
  and `discountedPrice` (new price), plus the campaign `rate`. Read product names
  and current favorites through `tx`.
- It never runs on an idempotent replay, so a replayed request cannot enqueue a
  second notification.
- If it throws, the whole campaign rolls back and the error propagates. Send
  email only after commit, never inside the hook.

## Verification

Use Node 24 and PostgreSQL 17 with `TEST_DATABASE_URL` pointing at a disposable
database ending in `_test`. Each integration file migrates its own random schema.

```sh
npm --prefix backend run db:validate
npm --prefix backend run db:generate
node --test --test-concurrency=1 backend/test/campaignPricing.test.js backend/test/campaign.integration.test.js
npm --prefix backend test
npm --prefix frontend test -- --maxWorkers=1
npm --prefix frontend run build
```

Results on the PR branch (base `main` at `1715f1a`):

- Campaign unit and integration tests: 14/14 passed, three consecutive runs.
- Full backend suite: 255/255 passed.
- Frontend: 189/189 passed (29 files). Production build passed.

The integration tests cover:

- rounding;
- listed products with zero stock;
- removed, awaiting-price and missing products;
- multi-product rollback;
- stale `previousPrice`;
- replay with the same key and input, and conflict on a different payload;
- concurrent duplicate applies, and replay from a fresh client;
- the no-compounding rule and concurrent competing campaigns;
- idempotent, concurrent and conditional end;
- hook rollback, and no hook call on replay;
- checkout charging the discounted price while the order and invoice keep it after the end;
- the database constraints.
