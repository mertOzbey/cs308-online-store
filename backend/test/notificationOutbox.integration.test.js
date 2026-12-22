import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { applyCampaign } from '../src/campaignService.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { createDatabaseClient } from '../src/db.js';
import { applyCampaignWithNotifications, enqueueCampaignNotifications, enqueueRefundNotification } from '../src/notificationIntegrations.js';
import { createNotificationDispatcher, enqueueNotification, NOTIFICATION_MAX_ATTEMPTS } from '../src/notificationOutbox.js';
import { createConfiguredNotificationDispatcher, startNotificationWorker } from '../src/notificationWorker.js';
import { changeReturn, createReturn } from '../src/returnService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase();
const exec = promisify(execFile);
const store = db.notificationOutbox;
beforeEach(() => store.deleteMany());

const from = 'Sulina Demo <shop@example.test>';
const accepted = message => ({ accepted: [message.to.address], rejected: [] });
const fixture = (dedupeKey = randomUUID()) => ({
  kind: 'DISCOUNT', dedupeKey, recipient: 'customer@example.test',
  payload: { campaignId: 1, currency: 'TRY', rate: '25.00',
    items: [{ productId: 1, name: 'Serum', basePrice: '19.99', discountedPrice: '14.99' }] },
});
const enqueue = payload => db.$transaction(tx => enqueueNotification(tx, payload));
const dispatcher = (sendMail, options = {}) =>
  createNotificationDispatcher({ db, from, transport: { sendMail }, ...options });

test('same-key concurrent enqueue preserves the winning snapshot; rollback leaves nothing to send', async () => {
  const payload = fixture();
  const results = await Promise.all([enqueue(payload), enqueue(payload)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(await enqueue({ ...payload, recipient: 'different@example.test' }), false);
  await assert.rejects(db.$transaction(async tx => {
    await enqueueNotification(tx, fixture());
    throw new Error('abort');
  }), /abort/);
  const [row] = await store.findMany();
  assert.equal(row.recipient, payload.recipient);
  assert.equal(await store.count(), 1);
});

test('two workers claim one committed row once, even while SMTP is in flight', async () => {
  await enqueue(fixture());
  let started, finish;
  const sending = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { finish = resolve; });
  const worker = dispatcher(async message => {
    started();
    await blocked;
    return accepted(message);
  });
  const first = worker.dispatchBatch({ limit: 1 });
  await sending;
  try {
    const second = await dispatcher(() => assert.fail('Claimed twice')).dispatchBatch();
    assert.equal(second.claimed, 0);
    assert.equal((await store.findFirstOrThrow()).status, 'sending');
  } finally {
    finish();
  }
  assert.equal((await first).sent, 1);
  assert.equal((await store.findFirstOrThrow()).attemptCount, 1);
});

test('a failed attempt is redacted, backed off, and retried after a restart with the same Message-ID', async () => {
  await enqueue(fixture());
  let time = Date.now() + 1000;
  const clock = () => new Date(time);
  const ids = [];
  const failure = dispatcher(message => {
    ids.push(message.messageId);
    throw new Error('raw SMTP details and private address');
  }, { clock });
  assert.equal((await failure.dispatchBatch()).failed, 1);
  const failed = await store.findFirstOrThrow();
  assert.equal(failed.lastError, 'SMTP_DELIVERY_FAILED');
  assert.equal(failed.attemptCount, 1);
  assert.equal((await failure.dispatchBatch()).claimed, 0);
  const freshDb = createDatabaseClient(url);
  try {
    time = failed.nextAttemptAt.getTime();
    const restarted = dispatcher(message => {
      ids.push(message.messageId);
      return accepted(message);
    }, { clock, db: freshDb });
    assert.equal((await restarted.dispatchBatch()).sent, 1);
    assert.equal((await restarted.dispatchBatch()).claimed, 0);
    assert.deepEqual(ids, [failed.messageId, failed.messageId]);
    const sent = await store.findFirstOrThrow();
    assert.equal(sent.attemptCount, 2);
    assert.equal(sent.lastError, null);
    assert.ok(sent.sentAt);
  } finally {
    await freshDb.$disconnect();
  }
});

test('expired leases are recovered, late completion is fenced and final expired attempts are parked', async () => {
  await enqueue(fixture());
  let time = Date.now() + 1000;
  const clock = () => new Date(time);
  let release, signal;
  const claimed = new Promise(resolve => { signal = resolve; });
  const original = dispatcher(async message => {
    signal();
    await new Promise(resolve => { release = resolve; });
    return accepted(message);
  }, { clock }).dispatchBatch();

  await claimed;
  const recovery = dispatcher(accepted, { clock });
  try {
    time = (await store.findFirstOrThrow()).leaseUntil.getTime();
    assert.equal((await recovery.dispatchBatch()).sent, 1);
  } finally {
    release();
  }
  assert.equal((await original).superseded, 1);
  assert.equal((await store.findFirstOrThrow()).attemptCount, 2);

  await enqueue(fixture());
  await store.updateMany({ where: { status: 'pending' }, data: {
    status: 'sending', attemptCount: NOTIFICATION_MAX_ATTEMPTS, lastAttemptAt: clock(), leaseUntil: clock(),
  } });
  assert.equal((await recovery.dispatchBatch()).claimed, 0);
  assert.equal((await store.findFirstOrThrow({ where: { status: 'failed' } })).lastError, 'SMTP_OUTCOME_UNKNOWN');
});

test('failed retries are bounded; malformed stored recipients never reach SMTP', async () => {
  await enqueue(fixture());
  let time = Date.now() + 1000;
  const worker = dispatcher(() => { throw new Error('Unavailable'); }, { clock: () => new Date(time) });
  for (let i = 0; i < NOTIFICATION_MAX_ATTEMPTS; i++) {
    assert.equal((await worker.dispatchBatch()).failed, 1);
    time = (await store.findFirstOrThrow()).nextAttemptAt.getTime();
  }
  assert.equal((await worker.dispatchBatch()).claimed, 0);
  await enqueue({ ...fixture(), recipient: 'shop@example.test,other@example.test' });
  assert.equal((await dispatcher(() => assert.fail('Unsafe recipient')).dispatchBatch()).failed, 1);
  assert.equal(await store.count({ where: { lastError: 'INVALID_NOTIFICATION' } }), 1);
});

async function user(role = 'CUSTOMER') {
  return db.user.create({ data: {
    role, name: 'Demo', email: randomUUID() + '@example.test', taxId: 'Demo',
    homeAddress: 'Demo Street', passwordHash: 'fixture',
  } });
}

async function product(name, price) {
  const category = await db.category.create({ data: { name: randomUUID() } });
  return db.product.create({ data: {
    name, model: 'Demo', description: 'Demo', stockQuantity: 10, serialNumber: randomUUID(),
    categoryId: category.id, warrantyStatus: 'Demo', distributorInformation: 'Demo', price,
  } });
}
const campaignInput = (...items) => ({
  idempotencyKey: randomUUID(), rate: '25',
  products: items.map(p => ({ productId: p.id, previousPrice: p.price.toFixed(2) })),
});

test('campaigns queue one digest per current customer with only matching favorites and survive SMTP failure', async () => {
  const [buyer, otherBuyer, unsubscribed, staff] = await Promise.all([
    user(), user(), user(), user('SALES_MANAGER'),
  ]);
  const serum = await product('Serum', '19.99');
  const cream = await product('Cream', '100.00');
  const brush = await product('Brush', '10.00');
  await db.favorite.createMany({ data: [
    { customerId: buyer.id, productId: serum.id }, { customerId: buyer.id, productId: cream.id },
    { customerId: otherBuyer.id, productId: cream.id }, { customerId: unsubscribed.id, productId: brush.id },
    { customerId: staff.id, productId: serum.id },
  ] });
  const input = campaignInput(serum, cream);
  const wakeResults = [];
  const worker = dispatcher(() => { throw new Error('Unavailable'); });
  const options = { wake: async () => {
    const visiblePrice = (await db.product.findUniqueOrThrow({ where: { id: serum.id } })).price.toFixed(2);
    const { failed } = await worker.dispatchBatch();
    wakeResults.push({ visiblePrice, failed });
  } };
  const campaign = await applyCampaignWithNotifications(db, input, options);
  assert.deepEqual(await applyCampaignWithNotifications(db, input, options), campaign);
  assert.deepEqual(wakeResults, [{ visiblePrice: '14.99', failed: 2 }]);
  const all = await store.findMany();
  assert.deepEqual(all.map(row => row.recipient).sort(), [buyer.email, otherBuyer.email].sort());
  assert.deepEqual(all.map(row => row.status), ['failed', 'failed']);
  const primaryDigest = all.find(row => row.recipient === buyer.email).payload;
  assert.deepEqual(primaryDigest, {
    campaignId: campaign.id, currency: 'TRY', rate: '25.00',
    items: [
      { productId: serum.id, name: 'Serum', basePrice: '19.99', discountedPrice: '14.99' },
      { productId: cream.id, name: 'Cream', basePrice: '100.00', discountedPrice: '75.00' },
    ],
  });
  assert.deepEqual(all.find(row => row.recipient === otherBuyer.email).payload.items, [primaryDigest.items[1]]);
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: cream.id } })).price.toFixed(2), '75.00');
});

test('an aborted campaign rolls back both price and populated notification outbox', async () => {
  const buyer = await user();
  const serum = await product('Serum', '19.99');
  await db.favorite.create({ data: { customerId: buyer.id, productId: serum.id } });
  await assert.rejects(applyCampaign(db, campaignInput(serum), {
    async afterApply(tx, campaign) {
      assert.equal(await enqueueCampaignNotifications(tx, campaign), 1);
      throw new Error('transaction abort');
    },
  }), /transaction abort/);
  assert.equal(await store.count(), 0);
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: serum.id } })).price.toFixed(2), '19.99');
});

test('receipt alone sends nothing; confirmed refund uses purchase owner and exact paid amount over local SMTP', async t => {
  const buyer = await user();
  const staff = await user('SALES_MANAGER');
  const serum = await product('Sérum', '19.99');
  const order = await confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: '59.97', currency: 'TRY' }, items: [{ productId: serum.id, quantity: 3 }],
  });
  await db.order.update({ where: { id: order.id }, data: { status: 'delivered' } });
  await db.user.update({ where: { id: buyer.id }, data: { email: 'changed@example.test' } });
  await db.product.update({ where: { id: serum.id }, data: { price: '10.00', name: 'New name' } });
  const { request } = await createReturn(db, buyer.id, order.id, { productId: serum.id, qty: 2, idempotencyKey: randomUUID() });
  await changeReturn(db, request.id, staff.id, 'decision', { decision: 'approve' });
  await changeReturn(db, request.id, staff.id, 'receive');
  assert.equal(await store.count(), 0);
  assert.equal(await db.mockSettlement.count({ where: { orderId: order.id } }), 0);

  await db.$transaction(async tx => {
    const refund = await tx.mockSettlement.create({ data: {
      orderId: order.id, returnRequestId: request.id, kind: 'RETURN_REFUND',
      operationKey: `return:${request.id}`, mockReference: 'MOCK-REFUND-TEST', amount: '39.98',
    } });
    await assert.rejects(enqueueRefundNotification(tx, refund), /purchase snapshot/);
    await tx.returnRequest.update({ where: { id: request.id }, data: { status: 'refunded', refundedAt: new Date() } });
    assert.equal(await enqueueRefundNotification(tx, refund), true);
    assert.equal(await enqueueRefundNotification(tx, refund), false);
  });

  let message;
  const smtp = new SMTPServer({
    disabledCommands: ['AUTH', 'STARTTLS'],
    onData(stream, _session, callback) {
      simpleParser(stream).then(parsed => { message = parsed; callback(); }, callback);
    },
  });
  smtp.listen(0, '127.0.0.1');
  await once(smtp.server, 'listening');
  t.after(() => new Promise(resolve => smtp.close(resolve)));

  const smtpEnv = {
    SMTP_MODE: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.server.address().port), SMTP_FROM: from,
  };
  const mail = createConfiguredNotificationDispatcher(db, smtpEnv);
  const worker = startNotificationWorker(mail);
  // stop drains the startup batch immediately, without waiting for a polling interval.
  await worker.stop();
  const row = await store.findFirstOrThrow();
  assert.equal(row.status, 'sent');
  assert.equal(row.dedupeKey, `refund:return:${request.id}:${buyer.id}`);
  assert.equal(message.messageId, row.messageId);
  assert.deepEqual(message.to.value.map(address => address.address), [buyer.email]);
  assert.equal(message.headers.get('content-type').value, 'text/plain');
  assert.match(message.text, /Item: Sérum\s+Quantity: 2\s+Refund amount: 39\.98 TRY\s+Mock refund reference: MOCK-REFUND-TEST/);
  assert.equal(message.attachments.length, 0);

  await enqueue(fixture());
  const script = fileURLToPath(new URL('../scripts/dispatch-notifications.js', import.meta.url));
  const { stdout } = await exec(process.execPath, [script, '1'], {
    env: { ...process.env, ...smtpEnv, DATABASE_URL: url },
  });
  assert.deepEqual(JSON.parse(stdout), { enabled: true, claimed: 1, sent: 1, failed: 0, superseded: 0 });
  assert.match(message.text, /25\.00% off your favorites[\s\S]*19\.99 TRY → 14\.99 TRY/);
});
