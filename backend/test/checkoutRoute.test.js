import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase();
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
let sessionToken;
let buyer;
let product;
let server;
let base;

async function createCustomer(name = 'Checkout Customer') {
  return db.user.create({ data: {
    name,
    email: `${randomUUID()}@example.test`,
    taxId: randomUUID(),
    passwordHash: 'test-only-hash',
    homeAddress: 'Çiçek Sokak 7, İstanbul',
  } });
}

async function createProduct(stockQuantity, price = '12.34') {
  return db.product.create({ data: {
    name: 'Güneş Kremi',
    model: 'SPF 50',
    serialNumber: randomUUID(),
    description: 'Test catalog product',
    stockQuantity,
    price,
    warrantyStatus: '24 months',
    distributorInformation: 'Sulina test distributor',
    category: { create: { name: randomUUID() } },
  } });
}

function requestBody(idempotencyKey, paymentToken = 'mock_approve', quantity = 2) {
  return {
    idempotencyKey,
    items: [{ productId: product.id, quantity, price: '0.01', customerId: 999999 }],
    paymentToken,
  };
}

function checkout(body, { authenticated = true, origin = config.allowedOrigins[0] } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: origin };
  if (authenticated) headers.Cookie = `${config.cookieName}=${sessionToken}`;
  return fetch(`${base}/api/checkout`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

async function counts(target = product) {
  return db.product.findUniqueOrThrow({
    where: { id: target.id },
    select: { stockQuantity: true, salesCount: true },
  });
}

beforeEach(async () => {
  sessionToken = randomBytes(32).toString('base64url');
  buyer = await createCustomer();
  product = await createProduct(5);
  await db.authSession.create({ data: {
    tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
    userId: buyer.id,
    expiresAt: new Date(Date.now() + 300000),
  } });
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test('checkout authenticates before trusting body identity or creating an attempt', async () => {
  const key = randomUUID();
  const guest = await checkout({ ...requestBody(key), customerId: 999999 }, { authenticated: false });
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: 'Authentication required.' });

  const untrusted = await checkout(requestBody(key), { origin: 'https://attacker.example.test' });
  assert.equal(untrusted.status, 403);
  assert.deepEqual(await counts(), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
});

async function sessionFor(role) {
  const user = await db.user.update({ where: { id: (await createCustomer(role)).id }, data: { role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id,
    expiresAt: new Date(Date.now() + 300000),
  } });
  return `${config.cookieName}=${token}`;
}

test('only customers can check out: guests get 401 and the three staff roles get 403', async () => {
  const send = (cookie) => fetch(`${base}/api/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: config.allowedOrigins[0], ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify(requestBody(randomUUID())),
  });

  const guest = await send();
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: 'Authentication required.' });

  for (const role of ['PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) {
    const staff = await send(await sessionFor(role));
    assert.equal(staff.status, 403, role);
    assert.deepEqual(await staff.json(), { error: 'Access is not permitted.' });
    assert.equal(staff.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(await counts(), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.order.count(), 0);

  const customer = await send(await sessionFor('CUSTOMER'));
  assert.equal(customer.status, 201);
  const body = await customer.json();
  assert.equal(body.payment.status, 'approved');
  assert.equal(body.order.total, '24.68');
  assert.deepEqual(body.invoiceEmail, { status: 'disabled' });
  assert.deepEqual(await counts(), { stockQuantity: 3, salesCount: 2 });
  assert.equal(await db.order.count(), 1);
});

test('decline then approval uses server prices, commits once and replays exactly', async () => {
  const decline = await checkout(requestBody(randomUUID(), 'mock_decline'));
  assert.equal(decline.status, 402);
  assert.deepEqual(await decline.json(), {
    code: 'PAYMENT_DECLINED',
    error: 'The mock bank declined the payment.',
  });
  assert.deepEqual(await counts(), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);

  const key = randomUUID();
  const firstResponse = await checkout(requestBody(key));
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json();
  assert.equal(first.payment.status, 'approved');
  assert.match(first.payment.reference, /^mock-pay-[0-9a-f]{16}$/);
  assert.equal(first.order.customerId, buyer.id);
  assert.equal(first.order.total, '24.68');
  assert.equal(first.order.items[0].unitPrice, '12.34');
  assert.equal(first.order.items[0].quantity, 2);
  const headers = { Cookie: `${config.cookieName}=${sessionToken}` };
  const history = await fetch(base + '/api/orders', { headers });
  assert.equal(history.status, 200);
  const [entry] = await history.json();
  assert.deepEqual(entry, { ...first.order, invoiceUrl: '/api/invoices/' + first.order.invoiceNumber });
  const invoice = await fetch(base + entry.invoiceUrl, { headers });
  assert.equal(invoice.status, 200);
  const receipt = await invoice.json();
  assert.equal(receipt.orderId, first.order.orderId);
  assert.equal(receipt.total, first.order.total);
  assert.deepEqual(await counts(), { stockQuantity: 3, salesCount: 2 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);

  const replayResponse = await checkout(requestBody(key));
  assert.equal(replayResponse.status, 201);
  assert.deepEqual(await replayResponse.json(), first);
  assert.deepEqual(await counts(), { stockQuantity: 3, salesCount: 2 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);

  const changed = await checkout(requestBody(key, 'mock_approve', 1));
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).code, 'IDEMPOTENCY_KEY_REUSED');
  assert.deepEqual(await counts(), { stockQuantity: 3, salesCount: 2 });
});

test('a product removed after entering the cart returns a stock conflict', async () => {
  await db.product.delete({ where: { id: product.id } });
  const response = await checkout(requestBody(randomUUID()));
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, 'STOCK_CONFLICT');
  assert.deepEqual(body.items, [{
    productId: product.id, requestedQuantity: 2, availableQuantity: 0, reason: 'PRODUCT_NOT_FOUND',
  }]);
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
});

test('client totals and customer IDs are rejected instead of reaching payment', async () => {
  for (const extra of [{ amount: '0.01' }, { customerId: 999999 }]) {
    const response = await checkout({ ...requestBody(randomUUID()), ...extra });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_CHECKOUT');
  }
  assert.deepEqual(await counts(), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
});

test('a stock conflict is terminal and never becomes an order or successful payment', async () => {
  const conflictBuyer = await createCustomer('Conflict Customer');
  const conflictToken = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    tokenHash: createHash('sha256').update(conflictToken).digest('hex'),
    userId: conflictBuyer.id,
    expiresAt: new Date(Date.now() + 300000),
  } });
  const scarce = await createProduct(1);
  const key = randomUUID();
  const body = {
    idempotencyKey: key,
    items: [{ productId: scarce.id, quantity: 2 }],
    paymentToken: 'mock_approve',
  };
  const headers = {
    'Content-Type': 'application/json',
    Origin: config.allowedOrigins[0],
    Cookie: `${config.cookieName}=${conflictToken}`,
  };
  const send = () => fetch(`${base}/api/checkout`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const firstResponse = await send();
  assert.equal(firstResponse.status, 409);
  const first = await firstResponse.json();
  assert.equal(first.code, 'STOCK_CONFLICT');
  assert.deepEqual(first.items, [{
    productId: scarce.id,
    requestedQuantity: 2,
    availableQuantity: 1,
    reason: 'INSUFFICIENT_STOCK',
  }]);
  assert.deepEqual(await counts(scarce), { stockQuantity: 1, salesCount: 0 });
  assert.equal(await db.order.count({ where: { customerId: conflictBuyer.id } }), 0);

  await db.product.update({ where: { id: scarce.id }, data: { stockQuantity: 5 } });
  const replayResponse = await send();
  assert.equal(replayResponse.status, 409);
  assert.deepEqual(await replayResponse.json(), first);
  assert.deepEqual(await counts(scarce), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.order.count({ where: { customerId: conflictBuyer.id } }), 0);
});

test('a persisted paid checkout replays after restart even when its product is removed', async () => {
  const key = randomUUID();
  const initial = await checkout(requestBody(key));
  assert.equal(initial.status, 201);
  const receipt = await initial.json();
  await db.product.update({ where: { id: product.id }, data: { listingState: 'removed', price: '99.99' } });
  for (const status of ['processing', 'in_transit', 'delivered']) {
    await db.order.update({ where: { id: receipt.order.orderId }, data: { status } });
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
    const replay = await checkout(requestBody(key));
    assert.equal(replay.status, 201, status);
    assert.deepEqual(await replay.json(), { ...receipt,
      order: { ...receipt.order, status: status === 'in_transit' ? 'in-transit' : status } });
    assert.deepEqual(await counts(), { stockQuantity: 3, salesCount: 2 });
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
    const differentCart = await checkout(requestBody(key, 'mock_approve', 1));
    assert.equal(differentCart.status, 409);
    const differentPayment = await checkout(requestBody(key, 'mock_decline'));
    assert.equal(differentPayment.status, 409);
  }
});
