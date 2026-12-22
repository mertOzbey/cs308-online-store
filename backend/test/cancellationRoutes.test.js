import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { readAuthConfig } from '../src/authConfig.js';
import { createSessionService } from '../src/sessions.js';
import { createTestApp } from './helpers/testApp.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase();
const config = readAuthConfig({ APP_ORIGIN: 'http://localhost:5173' });

async function startServer(t) {
  const server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  return (path, { cookie, method = 'GET', data, origin = config.allowedOrigins[0], raw } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }),
        ...(raw !== undefined ? { 'Content-Type': 'text/plain' } : {}),
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: raw ?? (data === undefined ? undefined : JSON.stringify(data)),
    });
}

async function session(role = 'CUSTOMER') {
  const account = await db.user.create({ data: {
    role, name: role, taxId: 'fixture', homeAddress: 'Demo', passwordHash: 'fixture',
    email: randomUUID() + '@example.test',
  } });
  const { token } = await createSessionService(db).issueSession(account.id);
  return `${config.cookieName}=${token}`;
}

async function purchase(t) {
  const request = await startServer(t);
  const owner = await session();
  const product = await db.product.create({ data: {
    name: 'Lamp', price: '12.50', stockQuantity: 5, model: 'L', description: 'Lamp',
    serialNumber: randomUUID(), warrantyStatus: 'Standard', distributorInformation: 'Demo',
    category: { create: { name: randomUUID() } },
  } });
  const payload = { idempotencyKey: randomUUID(), paymentToken: 'mock_approve',
    items: [{ productId: product.id, quantity: 2 }] };
  const checkout = (send = request, data = payload) => send('/api/checkout', { cookie: owner, method: 'POST', data });
  const response = await checkout();
  assert.equal(response.status, 201);
  const original = await response.json();
  const { orderId } = original.order;
  const path = `/api/orders/${orderId}/cancel`;
  return {
    request, owner, product, orderId, original, checkout, payload, path,
    cancel: (extras = {}) => request(path, { cookie: owner, method: 'POST', data: {}, ...extras }),
    dispatch: (cookie, status = 'in-transit') => request(`/api/deliveries/${orderId}/status`, {
      cookie, method: 'PATCH', data: { status },
    }),
    counts: () => db.product.findUniqueOrThrow({ where: { id: product.id },
      select: { stockQuantity: true, salesCount: true } }),
    voids: () => db.mockSettlement.count({ where: { orderId } }),
  };
}

test('cancel requires a customer session, trusted origin, owned order, canonical ID and empty body', async t => {
  const x = await purchase(t);
  assert.equal((await x.cancel({ cookie: undefined })).status, 401);
  assert.equal((await x.cancel({ origin: undefined, cookie: await session('PRODUCT_MANAGER') })).status, 403);
  for (const role of ['PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) {
    assert.equal((await x.cancel({ cookie: await session(role) })).status, 403);
  }
  assert.equal((await x.cancel({ origin: null })).status, 403);
  assert.equal((await x.cancel({ origin: 'https://untrusted.example.test' })).status, 403);
  assert.equal((await x.cancel({ cookie: await session() })).status, 404);
  const post = { cookie: x.owner, method: 'POST' };
  for (const id of ['0', '01', '1.0', '2147483648']) {
    assert.equal((await x.request(`/api/orders/${id}/cancel`, post)).status, 404);
  }
  for (const data of [[], null, { customerId: 1 }, { amount: '1.00' }]) {
    assert.equal((await x.cancel({ data })).status, 400);
  }
  assert.equal((await x.request(x.path, { ...post, raw: '{}' })).status, 400);
  assert.equal((await x.request(x.path + '?amount=1', post)).status, 400);
  assert.equal(await x.voids(), 0);
  assert.deepEqual(await x.counts(), { stockQuantity: 3, salesCount: 2 });
});

test('duplicate cancellation and checkout replay survive a fresh server and a removed product', async t => {
  const x = await purchase(t);
  await db.product.update({ where: { id: x.product.id }, data: { listingState: 'removed', price: '99' } });
  const responses = await Promise.all([x.cancel(), x.cancel(), x.cancel()]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const receipts = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(receipts[0], receipts[1]);
  assert.deepEqual(receipts[0], receipts[2]);
  assert.equal(receipts[0].settlement.amount, '25.00');

  const fresh = await startServer(t);
  const repeated = await fresh(x.path, { cookie: x.owner, method: 'POST' });
  assert.deepEqual(await repeated.json(), receipts[0]);
  for (const server of [x.request, fresh]) {
    const replay = await x.checkout(server);
    assert.equal(replay.status, 201);
    assert.deepEqual(await replay.json(), {
      ...x.original, order: { ...x.original.order, status: 'cancelled' },
    });
    assert.equal((await x.checkout(server, { ...x.payload, paymentToken: 'mock_decline' })).status, 409);
    assert.equal((await x.checkout(server, { ...x.payload,
      items: [{ productId: x.product.id, quantity: 1 }],
    })).status, 409);
  }
  assert.equal(await x.voids(), 1);
  assert.deepEqual(await x.counts(), { stockQuantity: 5, salesCount: 0 });
  assert.equal((await db.product.findUnique({ where: { id: x.product.id } })).listingState, 'removed');
  assert.equal(await db.order.count({ where: { items: { some: { productId: x.product.id } } } }), 1);
  const eligible = await x.request(`/api/orders/${x.orderId}/returns`, { cookie: x.owner });
  assert.equal(eligible.status, 200);
  assert.equal((await eligible.json()).eligible, false);
  const returnAttempt = await x.request(`/api/orders/${x.orderId}/returns`, {
    cookie: x.owner, method: 'POST',
    data: { productId: x.product.id, qty: 1, idempotencyKey: randomUUID() },
  });
  assert.equal(returnAttempt.status, 409);
  assert.equal((await returnAttempt.json()).code, 'RETURN_INELIGIBLE');
});

test('delivery and cancellation contend for the same processing order', async t => {
  const x = await purchase(t);
  const manager = await session('PRODUCT_MANAGER');
  const [cancel, dispatch] = await Promise.all([x.cancel(), x.dispatch(manager)]);
  assert.deepEqual([cancel.status, dispatch.status].sort(), [200, 409]);
  const order = await db.order.findUniqueOrThrow({ where: { id: x.orderId } });
  if (cancel.ok) {
    assert.equal(order.status, 'cancelled');
    assert.equal((await x.dispatch(manager, 'delivered')).status, 409);
    assert.equal(await x.voids(), 1);
    assert.deepEqual(await x.counts(), { stockQuantity: 5, salesCount: 0 });
  } else {
    assert.equal(order.status, 'in_transit');
    assert.equal(await x.voids(), 0);
    assert.deepEqual(await x.counts(), { stockQuantity: 3, salesCount: 2 });
  }
});

test('in-transit and delivered orders reject cancellation, and inventory conflicts roll back', async t => {
  const x = await purchase(t);
  const manager = await session('PRODUCT_MANAGER');

  await db.product.update({ where: { id: x.product.id }, data: { salesCount: 1 } });
  const failure = await x.cancel();
  assert.equal(failure.status, 409);
  assert.equal((await failure.json()).code, 'INVENTORY_CONFLICT');
  const saved = await db.order.findUniqueOrThrow({ where: { id: x.orderId } });
  assert.equal(saved.status, 'processing');
  assert.equal(saved.cancelledAt, null);
  assert.deepEqual(await x.counts(), { stockQuantity: 3, salesCount: 1 });

  for (const status of ['in-transit', 'delivered']) {
    assert.equal((await x.dispatch(manager, status)).status, 200);
    const response = await x.cancel();
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'ORDER_NOT_CANCELLABLE');
  }
  assert.equal(await x.voids(), 0);
});
