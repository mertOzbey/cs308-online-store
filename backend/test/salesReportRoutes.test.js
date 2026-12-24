import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { applyCampaign, endCampaign } from '../src/campaignService.js';
import { cancelOrder } from '../src/cancellationService.js';
import { changeReturn, createReturn } from '../src/returnService.js';
import { refundReturn } from '../src/refundService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const users = {};
let server;
let base;
let lamp;
let placed;

async function sessionFor(role, name = role) {
  const user = await db.user.create({ data: { name, email: `${randomUUID()}@example.test`, taxId: name,
    homeAddress: name + ' Street', passwordHash: 'test-only-hash', role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  return { id: user.id, cookie: `${config.cookieName}=${token}` };
}

async function buy(customer, quantity, amount) {
  return confirmApprovedOrder(db, { customerId: customer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount, currency: 'TRY' }, items: [{ productId: lamp.id, quantity }] });
}

// A real ledger: a discounted purchase with a partial refund, and a cancelled full-price purchase.
async function setup() {
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) users[role] = await sessionFor(role);
  users.BOB = await sessionFor('CUSTOMER', 'Bob');
  lamp = await db.product.create({ data: { name: 'Lamp', price: '100.00', stockQuantity: 50, model: 'L',
    serialNumber: 'lamp-41', description: 'Desk lamp', warrantyStatus: 'Active', distributorInformation: 'Sulina',
    category: { create: { name: 'Lighting' } } } });

  const campaign = await applyCampaign(db, { idempotencyKey: randomUUID(), rate: '25',
    products: [{ productId: lamp.id, previousPrice: '100.00' }] });
  const discounted = await buy(users.CUSTOMER, 2, '150.00');
  await endCampaign(db, { campaignId: campaign.id });
  const full = await buy(users.BOB, 1, '100.00');

  // Purchase days in Istanbul: 5 December, and 6 December (21:30 UTC on the 5th).
  await db.order.update({ where: { id: discounted.id }, data: { purchasedAt: new Date('2026-12-05T10:00:00Z') } });
  await db.order.update({ where: { id: full.id }, data: { purchasedAt: new Date('2026-12-05T21:30:00Z') } });

  await cancelOrder(db, { customerId: users.BOB.id, orderId: full.id });
  await db.mockSettlement.updateMany({ where: { orderId: full.id }, data: { confirmedAt: new Date('2026-12-07T08:00:00Z') } });

  await db.order.update({ where: { id: discounted.id }, data: { status: 'delivered' } });
  const request = await createReturn(db, users.CUSTOMER.id, discounted.id,
    { productId: lamp.id, qty: 1, idempotencyKey: randomUUID() }, () => new Date('2026-12-06T09:00:00Z'));
  const returnId = request.request.id;
  await changeReturn(db, returnId, users.SALES_MANAGER.id, 'decision', { decision: 'approve' });
  await changeReturn(db, returnId, users.SALES_MANAGER.id, 'receive');
  await refundReturn(db, { returnId, actorId: users.SALES_MANAGER.id });
  const refundedAt = new Date('2026-12-08T10:00:00Z');
  await db.returnRequest.update({ where: { id: returnId }, data: { refundedAt } });
  await db.mockSettlement.updateMany({ where: { returnRequestId: returnId }, data: { confirmedAt: refundedAt } });

  // The catalog price today is irrelevant to every past figure.
  await db.product.update({ where: { id: lamp.id }, data: { price: '500.00' } });
  placed = { discounted, full, returnId };

  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}

after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));

const report = (query, user = users.SALES_MANAGER) =>
  fetch(`${base}/api/sales/reports?${query}`, { headers: user ? { Cookie: user.cookie } : {} });

test('only sales managers can read the report, always uncached', async () => {
  const guest = await report('from=2026-12-05&to=2026-12-08', null);
  assert.equal(guest.status, 401);
  assert.equal(guest.headers.get('cache-control'), 'no-store');
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT']) {
    const denied = await report('from=2026-12-05&to=2026-12-08', users[role]);
    assert.equal(denied.status, 403, role);
    assert.equal(denied.headers.get('cache-control'), 'no-store');
  }
  const allowed = await report('from=2026-12-05&to=2026-12-08');
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('cache-control'), 'no-store');
});

test('revenue, reversals, 50% cost and profit come from purchases and the confirmed ledger', async () => {
  const body = await (await report('from=2026-12-05&to=2026-12-08')).json();
  assert.deepEqual([body.from, body.to, body.timeZone, body.currency], ['2026-12-05', '2026-12-08', 'Europe/Istanbul', 'TRY']);
  assert.deepEqual(body.totals, {
    grossRevenue: '250.00', voidedRevenue: '100.00', refundedRevenue: '75.00', netRevenue: '75.00',
    soldCost: '125.00', reversedCost: '87.50', netCost: '37.50', profit: '37.50',
    counts: { orders: 2, voids: 1, refunds: 1 },
  });
  const pick = ({ date, grossRevenue, voidedRevenue, refundedRevenue, netRevenue, netCost, profit }) =>
    [date, grossRevenue, voidedRevenue, refundedRevenue, netRevenue, netCost, profit];
  assert.deepEqual(body.days.map(pick), [
    // 2 x 75.00 at the campaign price; cost 2 x 37.50.
    ['2026-12-05', '150.00', '0.00', '0.00', '150.00', '75.00', '75.00'],
    // Bought at 100.00 at 21:30 UTC on the 5th, which is the 6th in Istanbul.
    ['2026-12-06', '100.00', '0.00', '0.00', '100.00', '50.00', '50.00'],
    // Cancelled on the 7th: the void and its cost reversal land on that day only.
    ['2026-12-07', '0.00', '100.00', '0.00', '-100.00', '-50.00', '-50.00'],
    // One of two units refunded at the paid 75.00; cost reversal 37.50.
    ['2026-12-08', '0.00', '0.00', '75.00', '-75.00', '-37.50', '-37.50'],
  ]);
});

test('period edges are Istanbul days and empty days are zero', async () => {
  const sixth = await (await report('from=2026-12-06&to=2026-12-06')).json();
  assert.deepEqual([sixth.totals.grossRevenue, sixth.totals.counts.orders, sixth.days.length], ['100.00', 1, 1]);
  const laterOnly = await (await report('from=2026-12-07&to=2026-12-10')).json();
  assert.deepEqual([laterOnly.totals.grossRevenue, laterOnly.totals.netRevenue, laterOnly.totals.profit],
    ['0.00', '-175.00', '-87.50']);
  assert.deepEqual(laterOnly.days.slice(2).map(entry => [entry.date, entry.netRevenue, entry.profit]),
    [['2026-12-09', '0.00', '0.00'], ['2026-12-10', '0.00', '0.00']]);
});

test('invalid periods and parameters are rejected with a code', async () => {
  for (const [query, code] of [['', 'DATE_REQUIRED'], ['from=2026-12-05', 'DATE_REQUIRED'],
    ['from=2026-02-30&to=2026-03-01', 'DATE_INVALID'], ['from=2026-12-08&to=2026-12-05', 'DATE_RANGE_ORDER'],
    ['from=2026-01-01&to=2027-01-02', 'DATE_RANGE_TOO_LONG'], ['from=2026-12-05&to=2026-12-06&page=2', 'UNKNOWN_PARAMETER']]) {
    const response = await report(query);
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).code, code, query);
  }
});

test('an inconsistent ledger entry makes the report fail closed', async () => {
  const [settlement] = await db.mockSettlement.findMany({ where: { orderId: placed.full.id } });
  await db.mockSettlement.update({ where: { id: settlement.id }, data: { amount: '1.00' } });
  try {
    const response = await report('from=2026-12-05&to=2026-12-08');
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.code, 'REPORT_INCONSISTENT');
    assert.deepEqual(body.problems, [{ settlementId: settlement.id, orderId: placed.full.id, reason: 'VOID_MISMATCH' }]);
    assert.equal(body.totals, undefined);
  } finally {
    await db.mockSettlement.update({ where: { id: settlement.id }, data: { amount: settlement.amount } });
  }
  assert.equal((await report('from=2026-12-05&to=2026-12-08')).status, 200);
});
