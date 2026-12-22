# SCRUM-39 and SCRUM-45 notification outbox

The additive `20261222110000_notification_outbox` migration creates
`NotificationOutbox`. Discount digests and refund confirmations are enqueued
in the same Prisma transaction as the business change. Delivery uses a
committed row and never participates in that transaction. Invoice PDF mail
continues to use `InvoiceEmailDelivery` and its existing service and routes.

## Contracts for the discount and refund changes

Import both entry points from `backend/src/notificationIntegrations.js`.

### Discount (05)

After enforcing the existing sales-manager and trusted-origin policies, call
`applyCampaignWithNotifications(db, input, { wake })`. The optional `wake`
callback runs only after a new campaign commits. The normal server worker
polls even when no callback is provided. The input and return value are the
existing [campaign contract](scrum-38-discounts.md).

The orchestration passes `enqueueCampaignNotifications(tx, campaign)` to
`applyCampaign` as its `afterApply` hook. It looks up favorites using the
transaction and snapshots one digest per current CUSTOMER with at least one
matching favorite. Staff and customers with no matching favorites are excluded.
The key is `discount:<campaignId>:<customerId>`. The private JSON payload
contains `campaignId`, `rate` (a decimal percentage string), `currency`, and
`items: [{ productId, name, basePrice, discountedPrice }]`, sorted by product ID.
Both prices use the campaign DTO's exact decimal strings. A replay does not
invoke the hook or enqueue. A rollback removes both the prices and its queued mail.

### Refund (04)

In the existing [return transaction](scrum-42-43-returns.md), persist the
confirmed `MockSettlement` (`kind: 'RETURN_REFUND'`, `operationKey:
'return:<id>'`), update the request to `refunded` with `refundedAt`, then call
`await enqueueRefundNotification(tx, settlement)` before returning from the
transaction. Pass the saved Prisma record so the helper can locate it by `id`
and independently verify its persisted kind, linked return, owner and exact
quantity × original unit price. The helper returns `true` for a new outbox
row, `false` for a duplicate or a missing/non-refund settlement, and throws if a
persisted refund contradicts the purchase snapshot. Never call it from receipt.
If a worker wakeup is available, call it after the transaction resolves.

The key is `refund:<operationKey>:<order.customerId>`. The recipient is the
purchase-time `Order.customerEmail`. The payload contains `orderId`,
`returnRequestId`, `productId`, `name`, `qty`, `amount` (settlement amount,
with exactly two decimal places), `currency` and `reference` (the mock reference).
Confirmation mail is plain text. No refund endpoint, UI, or order mutation is
added by this change.

### Storage and delivery

`enqueueNotification(tx, { kind, dedupeKey, recipient, payload })` in
`backend/src/notificationOutbox.js` returns whether it inserted a row. A
duplicate key preserves the first snapshot and status. The recipient and
allowlisted payload are private and must stay out of API responses and logs.
SMTP gets a validated single sender and recipient, fixed English subjects,
and a stable Message-ID derived from the key. Errors are stored as fixed codes.
A legacy address that cannot be sent safely is marked `INVALID_NOTIFICATION`
without making an SMTP call.

The Express entry point starts delivery immediately and scans again every five
seconds. Each batch reads at most 20 ready rows by default (hard maximum 50).
An atomic compare-and-set gives each candidate one two-minute lease and
increments its attempt counter before SMTP runs. An expired lease can be
reclaimed after a restart. A late worker cannot overwrite the result of a
newer claim. Failed attempts retry after 30, 60, 120 and 240 seconds, with a
maximum of five total attempts. A final expired claim is marked
`SMTP_OUTCOME_UNKNOWN`. With SMTP disabled, pending rows are left untouched.

If SMTP accepts a message but the connection or process fails before the result
is recorded, recovery can send it again. The same Message-ID is used for every
attempt, but receiver-side deduplication and exactly-once delivery are not
guaranteed. Here `sent` means the next SMTP server accepted the recipient.
Environments that run multiple workers should keep their system clocks in sync.

## Mailpit and recovery

Use a disposable local database for demos and the dedicated `*_test` database
for automated tests. Configure these in the ignored `backend/.env`:

```dotenv
SMTP_MODE=test
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_FROM="Sulina Demo <no-reply@sulina.test>"
```

From `backend/`:

```sh
docker compose up -d --wait db mailpit
npm run db:generate
npm run db:deploy
npm start
```

Inspect captured mail at <http://localhost:8025>. If Mailpit is stopped and
restarted, the built-in worker recovers eligible rows on its next poll. You can
also process one bounded batch from a separate process:

```sh
npm run notifications:dispatch -- 20
```

The CLI prints counts only and respects retry time and attempt limits. A
disabled result means SMTP is not configured. A terminal failure requires
operator investigation. In particular, establish whether the SMTP server
accepted a message before considering an out-of-band resend. The CLI itself
does not reset terminal attempts or resend sent rows.

For injection, instantiate
`createNotificationDispatcher({ db, from, transport })` from
`backend/src/notificationOutbox.js`. The transport implements
`sendMail(message)` and reports `{ accepted: [...], rejected: [...] }`. The
configured worker in `backend/src/notificationWorker.js` uses the existing
SMTP settings and Nodemailer transport. Tests run against real migrated
PostgreSQL schemas and injected or loopback SMTP, independently of any real
mail provider. The campaign and refund consumer PRs own HTTP/browser
acceptance for those flows, and the combined demo follows separately.

```sh
node --test --test-concurrency=1 test/notificationMessage.test.js test/notificationOutbox.integration.test.js
```
