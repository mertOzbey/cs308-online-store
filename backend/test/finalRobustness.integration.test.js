import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { RETURN_WINDOW_MS, createReturn, listCustomerReturns } from '../src/returnService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

// FINAL-06 (Course Project 11, 12, 16, 18): races and boundaries on a real PostgreSQL schema.
const { db } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const users = {};
let server;
let base;
let origin;
let categoryId;

async function sessionFor(role) {
  const user = await db.user.create({ data: { name: role, email: `${randomUUID()}@example.test`, taxId: role,
    homeAddress: role + ' Street 1', passwordHash: 'test-only-hash', role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  return { id: user.id, cookie: `${config.cookieName}=${token}` };
}

async function setup() {
  users.customer = await sessionFor('CUSTOMER');
  users.manager = await sessionFor('PRODUCT_MANAGER');
  categoryId = (await db.category.create({ data: { name: 'Final robustness' } })).id;
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  origin = config.allowedOrigins?.[0] ?? 'http://localhost:5173';
}

after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));

const product = (price, stockQuantity) => db.product.create({ data: { name: 'Item ' + randomUUID().slice(0, 8),
  price, stockQuantity, model: 'M', serialNumber: randomUUID(), description: 'Robustness item',
  warrantyStatus: 'Active', distributorInformation: 'Sulina', categoryId } });
const checkout = (productId, amount, quantity = 1, idempotencyKey = randomUUID()) => confirmApprovedOrder(db, {
  customerId: users.customer.id, idempotencyKey, payment: { status: 'approved', reference: 'mock_' + randomUUID() },
  quote: { amount, currency: 'TRY' }, items: [{ productId, quantity }],
});
const stockOf = async id => (await db.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

test('the 30-day return window is decided on both sides of its last millisecond with a fixed clock', async () => {
  const item = await product('75.00', 10);
  const purchasedAt = new Date('2026-11-01T09:00:00.000Z');
  const end = new Date(purchasedAt.getTime() + RETURN_WINDOW_MS);
  assert.equal(end.toISOString(), '2026-12-01T09:00:00.000Z');
  const deliveredOrder = async () => {
    const order = await checkout(item.id, '75.00');
    return db.order.update({ where: { id: order.id }, data: { status: 'delivered', purchasedAt } });
  };
  const inside = await deliveredOrder();
  const outside = await deliveredOrder();
  const body = () => ({ productId: item.id, qty: 1, idempotencyKey: randomUUID() });

  assert.equal((await listCustomerReturns(db, users.customer.id, inside.id, end)).eligible, true);
  assert.equal((await listCustomerReturns(db, users.customer.id, inside.id, new Date(end.getTime() + 1))).eligible, false);
  const accepted = await createReturn(db, users.customer.id, inside.id, body(), () => end);
  assert.equal(accepted.request.status, 'pending');
  await assert.rejects(createReturn(db, users.customer.id, outside.id, body(), () => new Date(end.getTime() + 1)),
    error => error.status === 409 && error.code === 'RETURN_INELIGIBLE');
  assert.equal(await db.returnRequest.count({ where: { orderId: outside.id } }), 0);
});

test('a price change racing a checkout never records a mixed or stale price', async () => {
  for (let round = 0; round < 8; round += 1) {
    const item = await product('100.00', 20);
    const key = randomUUID();
    const [result] = await Promise.allSettled([
      checkout(item.id, '100.00', 2, key),
      db.product.update({ where: { id: item.id }, data: { price: '120.00' } }),
    ]);
    const order = await db.order.findUnique({ where: { customerId_idempotencyKey: { customerId: users.customer.id, idempotencyKey: key } },
      include: { items: true } });
    if (result.status === 'fulfilled') {
      // The order transaction read 100.00 before the change committed: total and lines agree with the approval.
      assert.equal(order.total.toFixed(2), '200.00');
      assert.deepEqual(order.items.map(line => [line.unitPrice.toFixed(2), line.lineTotal.toFixed(2)]), [['100.00', '200.00']]);
      assert.equal(await stockOf(item.id), 18);
    } else {
      assert.equal(result.reason.code, 'INVALID_CHECKOUT', `round ${round}`);
      assert.equal(order, null);
      assert.equal(await stockOf(item.id), 20);
    }
  }
  // After the change, the old approval can never be used: nothing is written.
  const item = await product('120.00', 5);
  await assert.rejects(checkout(item.id, '100.00'), error => error.code === 'INVALID_CHECKOUT');
  assert.equal(await stockOf(item.id), 5);
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).salesCount, 0);
});

test('a manager stock edit racing the last-unit checkout never loses either change', async () => {
  for (let round = 0; round < 8; round += 1) {
    const item = await product('10.00', 1);
    const [sale, edit] = await Promise.allSettled([
      checkout(item.id, '10.00'),
      fetch(`${base}/api/admin/catalog/products/${item.id}/stock`, { method: 'PATCH',
        headers: { Cookie: users.manager.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ previousQuantity: 1, stockQuantity: 5 }) }),
    ]);
    const editStatus = edit.value.status;
    const stock = await stockOf(item.id);
    assert.equal(sale.status, 'fulfilled', `round ${round}: the unit was in stock either way`);
    if (editStatus === 409) {
      // The sale committed first; the edit was based on a stale quantity and changed nothing.
      assert.equal(stock, 0);
    } else {
      assert.equal(editStatus, 204, `round ${round}`);
      // The edit committed first; the sale then took one of the five units.
      assert.equal(stock, 4);
    }
  }
});
