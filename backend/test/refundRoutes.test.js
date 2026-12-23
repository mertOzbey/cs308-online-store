import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { createReturn, changeReturn } from '../src/returnService.js';
import { refundReturn } from '../src/refundService.js';
import { applyCampaign, endCampaign } from '../src/campaignService.js';
import { createDatabaseClient } from '../src/db.js';
import { loadInvoiceData } from '../src/invoiceData.js';
import { createNotificationDispatcher } from '../src/notificationOutbox.js';

const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const { db, url } = useTestDatabase({ afterMigrate: setup });
const users = {};
let server, base;

async function setup() {
  for (const [name, role] of [['buyer','CUSTOMER'], ['rival','CUSTOMER'], ['sales','SALES_MANAGER'], ['manager','PRODUCT_MANAGER'], ['support','SUPPORT_AGENT']]) {
    const user = await db.user.create({ data: { name, role, email: `${name}@example.test`, taxId: name, homeAddress: 'Demo', passwordHash: 'fixture' } });
    const token = randomBytes(32).toString('base64url');
    await db.authSession.create({ data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 300000) } });
    users[name] = { ...user, cookie: `${config.cookieName}=${token}` };
  }
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}
after(() => server && new Promise(resolve => server.close(resolve)));

async function purchase({ quantity = 3, discounted = false } = {}) {
  const category = await db.category.create({ data: { name: randomUUID() } });
  const product = await db.product.create({ data: { name: 'Cream', model: 'Test', serialNumber: randomUUID(), description: 'Test', stockQuantity: quantity + 2, price: discounted ? '100.00' : '10.25', warrantyStatus: 'Test', distributorInformation: 'Test', categoryId: category.id } });
  let campaign;
  if (discounted) campaign = await applyCampaign(db, { idempotencyKey: randomUUID(), rate: '25', products: [{ productId: product.id, previousPrice: '100.00' }] });
  const paid = discounted ? 7500n : 1025n;
  const cents = paid * BigInt(quantity);
  const amount = `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
  const checkout = await confirmApprovedOrder(db, { customerId: users.buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' }, quote: { amount, currency: 'TRY' }, items: [{ productId: product.id, quantity }] });
  const order = await db.order.update({ where: { id: checkout.id }, data: { status: 'delivered' } });
  if (campaign) await endCampaign(db, { campaignId: campaign.id });
  return { product, order };
}

async function requestReturn(fixture, qty = 1, state = 'received') {
  const { request } = await createReturn(db, users.buyer.id, fixture.order.id, { productId: fixture.product.id, qty, idempotencyKey: randomUUID() });
  if (state !== 'pending') await changeReturn(db, request.id, users.sales.id, 'decision', { decision: state === 'rejected' ? 'reject' : 'approve' });
  if (state === 'received') await changeReturn(db, request.id, users.sales.id, 'receive');
  return request.id;
}

function http(path, who, method = 'GET', body, origin = config.allowedOrigins[0], type = 'application/json') {
  return fetch(base + path, { method, headers: { Origin: origin, ...(who ? { Cookie: who.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': type }) }, ...(body === undefined ? {} : { body: type === 'application/json' ? JSON.stringify(body) : body }) });
}
const refundPath = id => `/api/sales/returns/${id}/refund`;
const issue = (id, who = users.sales, body = {}) => http(refundPath(id), who, 'POST', body);
const counters = fixture => db.product.findUniqueOrThrow({ where: { id: fixture.product.id }, select: { stockQuantity: true, salesCount: true, price: true, listingState: true } });
const entries = fixture => db.mockSettlement.findMany({ where: { orderId: fixture.order.id } });
const outbox = id => db.notificationOutbox.findUnique({ where: { dedupeKey: `refund:return:${id}:${users.buyer.id}` } });

test('discounted partial refund, unchanged invoice, original email, removed product and owner DTO', async () => {
  const f = await purchase({ discounted: true });
  const id = await requestReturn(f, 2);
  const invoice = await loadInvoiceData(db, { orderId: f.order.id, customerId: users.buyer.id });
  await db.product.update({ where: { id: f.product.id }, data: { listingState: 'removed', price: '120.00' } });
  const before = await counters(f);
  assert.equal(await outbox(id), null);
  assert.equal((await entries(f)).length, 0);
  await db.user.update({ where: { id: users.buyer.id }, data: { email: 'changed@example.test' } });
  try {
    const res = await issue(id); assert.equal(res.status, 200);
    const result = await res.json();
    assert.equal(result.status, 'refunded');
    assert.equal(result.refund.amount, '150.00');
    assert.match(result.refund.reference, /^mock-refund-/);
    const [ledger] = await entries(f);
    assert.equal(ledger.returnRequestId, id);
    assert.equal(ledger.operationKey, `return:${id}`);
    assert.equal(ledger.amount.toFixed(2), '150.00');
    assert.deepEqual(await counters(f), { ...before, stockQuantity: before.stockQuantity + 2, salesCount: before.salesCount - 2 });
    assert.deepEqual(await loadInvoiceData(db, { orderId: f.order.id, customerId: users.buyer.id }), invoice);
    const queued = await outbox(id);
    assert.equal(queued.recipient, users.buyer.email);
    assert.equal(queued.payload.qty, 2);
    assert.equal(queued.payload.amount, '150.00');
    assert.equal(queued.payload.reference, result.refund.reference);
    const data = await (await http(`/api/orders/${f.order.id}/returns`, users.buyer)).json();
    assert.deepEqual(data.requests[0].refund, result.refund);
    assert.equal((await http(`/api/orders/${f.order.id}/returns`, users.rival)).status, 404);
    const sales = await (await http('/api/sales/returns?status=refunded', users.sales)).json();
    assert.deepEqual(sales.find(row => row.id === id).refund, result.refund);
  } finally {
    await db.user.update({ where: { id: users.buyer.id }, data: { email: users.buyer.email } });
  }
});

test('HTTP roles, origin, strict body and ID, and invalid states reject without mutation', async () => {
  const f = await purchase();
  const id = await requestReturn(f, 1);
  for (const who of [users.buyer, users.rival, users.manager, users.support]) assert.equal((await issue(id, who)).status, 403);
  assert.equal((await http(refundPath(id), null, 'POST', {})).status, 401);
  assert.equal((await http(refundPath(id), users.sales, 'POST', {}, 'https://untrusted.example')).status, 403);
  for (const body of [{ amount: '0.01' }, { qty: 2 }, { orderId: f.order.id }, []]) assert.equal((await issue(id, users.sales, body)).status, 400);
  assert.equal((await http(refundPath(id), users.sales, 'POST', 'x', config.allowedOrigins[0], 'text/plain')).status, 400);
  assert.equal((await http(refundPath(id) + '?amount=1', users.sales, 'POST', {})).status, 400);
  for (const badId of ['0', '01', 'nonsense', '2147483648', '2147483647']) assert.equal((await issue(badId)).status, 404);
  const denied = await purchase();
  for (const state of ['pending', 'approved', 'rejected']) {
    const other = await requestReturn(denied, 1, state);
    assert.equal((await issue(other)).status, 409);
  }
  await db.order.update({ where: { id: f.order.id }, data: { status: 'cancelled', cancelledAt: new Date() } });
  assert.equal((await issue(id)).status, 409);
  assert.equal((await entries(f)).length, 0);
  assert.equal(await outbox(id), null);
});

test('concurrent duplicate requests and new Prisma client replay the same persisted receipt', async () => {
  const f = await purchase();
  const id = await requestReturn(f, 2);
  const before = await counters(f);
  const responses = await Promise.all(Array.from({ length: 6 }, () => issue(id)));
  for (const res of responses) assert.equal(res.status, 200);
  const receipts = await Promise.all(responses.map(res => res.json()));
  for (const value of receipts) assert.deepEqual(value, receipts[0]);
  const newDb = createDatabaseClient(url);
  try { assert.deepEqual(await refundReturn(newDb, { returnId: id, actorId: users.sales.id }), receipts[0]); }
  finally { await newDb.$disconnect(); }
  assert.equal((await entries(f)).length, 1);
  assert.equal(await db.notificationOutbox.count({ where: { dedupeKey: `refund:return:${id}:${users.buyer.id}` } }), 1);
  assert.deepEqual(await counters(f), { ...before, stockQuantity: before.stockQuantity + 2, salesCount: before.salesCount - 2 });
});

test('separate partial requests share an aggregate cap, including inconsistent excess requests', async () => {
  const f = await purchase({ quantity: 2 });
  const a = await requestReturn(f, 1);
  const b = await requestReturn(f, 1);
  const results = await Promise.all([issue(a), issue(b)]);
  assert.deepEqual(results.map(res => res.status), [200, 200]);
  assert.equal((await entries(f)).length, 2);
  // Corrupt reservation fixture: the refund service must independently enforce the purchased cap.
  const excess = await db.returnRequest.create({ data: { orderId: f.order.id, productId: f.product.id, customerId: users.buyer.id, qty: 1, idempotencyKey: randomUUID(), status: 'received', receivedAt: new Date(), receivedById: users.sales.id } });
  const before = await counters(f);
  assert.equal((await issue(excess.id)).status, 409);
  assert.deepEqual(await counters(f), before);
  assert.equal((await entries(f)).length, 2);
  assert.equal(await outbox(excess.id), null);
});

test('competing oversized reservations cannot both settle the same purchased units', async () => {
  const f = await purchase({ quantity: 3 });
  const a = await requestReturn(f, 2);
  const b = await db.returnRequest.create({ data: { orderId: f.order.id, productId: f.product.id, customerId: users.buyer.id, qty: 2, idempotencyKey: randomUUID(), status: 'received', receivedAt: new Date(), receivedById: users.sales.id } });
  const results = await Promise.all([issue(a), issue(b.id)]);
  assert.deepEqual(results.map(res => res.status).sort(), [200, 409]);
  assert.equal((await entries(f)).length, 1);
  const state = await counters(f);
  assert.equal(state.stockQuantity, 4);
  assert.equal(state.salesCount, 1);
});

test('inventory conflict and enqueue failure roll back status, stock, ledger and outbox', async () => {
  const f = await purchase();
  const id = await requestReturn(f, 2);
  await db.product.update({ where: { id: f.product.id }, data: { stockQuantity: 2_147_483_647 } });
  assert.equal((await issue(id)).status, 409);
  await db.product.update({ where: { id: f.product.id }, data: { stockQuantity: 2 } });
  const before = await counters(f);
  await assert.rejects(refundReturn(db, { returnId: id, actorId: users.sales.id }, { enqueue: async () => { throw new Error('fixture abort'); } }), /fixture abort/);
  assert.deepEqual(await counters(f), before);
  assert.equal((await db.returnRequest.findUnique({ where: { id } })).status, 'received');
  assert.equal((await entries(f)).length, 0);
  assert.equal(await outbox(id), null);
  assert.equal((await issue(id)).status, 200);
});

test('a refunded request without its matching durable settlement is never restocked or synthesized', async () => {
  const f = await purchase();
  const id = await requestReturn(f);
  await db.returnRequest.update({ where: { id }, data: { status: 'refunded', refundedAt: new Date() } });
  const before = await counters(f);
  assert.equal((await issue(id)).status, 503);
  assert.deepEqual(await counters(f), before);
  assert.equal((await entries(f)).length, 0);
  assert.equal(await outbox(id), null);
});

test('SMTP failure and retry on a real refund row do not repeat the business transaction', async () => {
  const f = await purchase();
  const id = await requestReturn(f);
  const result = await (await issue(id)).json();
  const before = await counters(f);
  const row = await outbox(id);
  // Only the row for this test is ready; keep previous test rows intact but not eligible.
  await db.notificationOutbox.updateMany({ where: { id: { not: row.id } }, data: { nextAttemptAt: new Date('2100-01-01') } });
  let time = Date.now() + 1000;
  const messages = [];
  const run = sendMail => createNotificationDispatcher({ db, from: 'shop@example.test', transport: { sendMail }, clock: () => new Date(time) }).dispatchBatch();
  assert.equal((await run(message => { messages.push(message); throw new Error('SMTP unavailable'); })).failed, 1);
  const failed = await outbox(id);
  assert.equal(failed.status, 'failed');
  assert.deepEqual(await (await issue(id)).json(), result);
  time = failed.nextAttemptAt.getTime();
  assert.equal((await run(message => { messages.push(message); return { accepted: [message.to.address], rejected: [] }; })).sent, 1);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].messageId, messages[1].messageId);
  assert.equal(messages[1].to.address, users.buyer.email);
  assert.match(messages[1].text, /10\.25 TRY/);
  assert.ok(messages[1].text.includes(result.refund.reference));
  assert.deepEqual(await counters(f), before);
  assert.equal((await entries(f)).length, 1);
  assert.equal((await outbox(id)).status, 'sent');
});
