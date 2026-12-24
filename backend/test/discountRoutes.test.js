import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createNotificationDispatcher } from '../src/notificationOutbox.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const ORIGIN = config.allowedOrigins[0];
const users = {};
let server;
let base;
let category;
let wakeCount;

async function sessionFor(role) {
  const user = await db.user.create({ data: { name: role, email: `${randomUUID()}@example.test`,
    taxId: 'TEST', homeAddress: 'Test Street 37', passwordHash: 'test-only-hash', role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  return { id: user.id, email: user.email, cookie: `${config.cookieName}=${token}` };
}

function request(method, path, user, body, origin = ORIGIN) {
  return fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(user ? { Cookie: user.cookie } : {}) } });
}

async function createListed(price = '100.00', overrides = {}) {
  return db.product.create({ data: { name: 'Discount test ' + randomUUID().slice(0, 6), model: 'DT-1',
    serialNumber: randomUUID(), description: 'Discount route test', stockQuantity: 9, salesCount: 1,
    price, listingState: 'listed', warrantyStatus: '12 months', distributorInformation: 'Test',
    categoryId: category.id, ...overrides } });
}

function applyBody(product, rate = '25', key = randomUUID()) {
  return {
    idempotencyKey: key,
    rate,
    products: [{ productId: product.id, previousPrice: typeof product.price?.toFixed === 'function'
      ? product.price.toFixed(2) : String(product.price) }],
  };
}

async function setup() {
  category = await db.category.create({ data: { name: 'Discounts ' + randomUUID() } });
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) {
    users[role] = await sessionFor(role);
  }
  wakeCount = 0;
  const dispatcher = createNotificationDispatcher({
    db, from: 'Shop <shop@example.test>', transport: null,
  });
  server = createTestApp(db, {
    authConfig: config,
    notificationWake: async () => {
      wakeCount++;
      await dispatcher.dispatchBatch();
    },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}

after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));

test('only sales managers can apply, list and end discounts with trusted origin', async () => {
  const product = await createListed();
  const body = applyBody(product);
  assert.equal((await request('POST', '/api/admin/catalog/discounts', null, body)).status, 401);
  assert.equal((await request('GET', '/api/admin/catalog/discounts')).status, 401);
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT']) {
    assert.equal((await request('POST', '/api/admin/catalog/discounts', users[role], body)).status, 403, role);
    assert.equal((await request('GET', '/api/admin/catalog/discounts', users[role])).status, 403, role);
  }
  assert.equal((await request('POST', '/api/admin/catalog/discounts', users.SALES_MANAGER, body,
    'https://attacker.example.test')).status, 403);
});

test('apply publishes storefront discount DTO, checkout uses 75, end restores 100, stock unchanged', async () => {
  const product = await createListed('100.00', { stockQuantity: 4, salesCount: 2 });
  const buyer = users.CUSTOMER;
  const key = randomUUID();
  const apply = await request('POST', '/api/admin/catalog/discounts', users.SALES_MANAGER, applyBody(product, '25', key));
  assert.equal(apply.status, 201);
  const campaign = await apply.json();
  assert.equal(campaign.rate, '25.00');
  assert.equal(campaign.items[0].discountedPrice, '75.00');
  assert.equal(wakeCount, 1);

  const list = await (await request('GET', '/api/products')).json();
  const row = list.find(entry => entry.id === product.id);
  assert.deepEqual(row.discount, { originalPrice: '100.00', rate: '25.00' });
  assert.equal(row.price, '75');
  const detail = await (await request('GET', `/api/products/${product.id}`)).json();
  assert.deepEqual(detail.discount, row.discount);

  const checkout = await request('POST', '/api/checkout', buyer, {
    idempotencyKey: randomUUID(), items: [{ productId: product.id, quantity: 1 }], paymentToken: 'mock_approve',
  });
  assert.equal(checkout.status, 201);
  const { order } = await checkout.json();
  assert.equal(order.total, '75.00');
  const stored = await db.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(stored.stockQuantity, 3);
  assert.equal(stored.salesCount, 3);

  const replay = await request('POST', '/api/admin/catalog/discounts', users.SALES_MANAGER, applyBody(product, '25', key));
  assert.equal(replay.status, 200);

  const ended = await request('POST', `/api/admin/catalog/discounts/${campaign.id}/end`, users.SALES_MANAGER, {});
  assert.equal(ended.status, 200);
  assert.equal((await (await request('GET', `/api/products/${product.id}`)).json()).discount, undefined);
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).price.toFixed(2), '100.00');
  assert.equal(stored.stockQuantity, 3);
  assert.equal(stored.salesCount, 3);
});

test('favorites enqueue one digest per customer via the real discount endpoint', async () => {
  const customer = await sessionFor('CUSTOMER');
  const other = await sessionFor('CUSTOMER');
  const product = await createListed('100.00');
  const ignored = await createListed('50.00');
  await db.favorite.createMany({ data: [
    { customerId: customer.id, productId: product.id },
    { customerId: other.id, productId: ignored.id },
  ] });
  await db.notificationOutbox.deleteMany();
  const response = await request('POST', '/api/admin/catalog/discounts', users.SALES_MANAGER, applyBody(product));
  assert.equal(response.status, 201);
  const campaign = await response.json();
  const rows = await db.notificationOutbox.findMany({ orderBy: { recipient: 'asc' } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recipient, customer.email);
  assert.equal(rows[0].payload.campaignId, campaign.id);
  assert.deepEqual(rows[0].payload.items, [{
    productId: product.id, name: product.name, basePrice: '100.00', discountedPrice: '75.00',
  }]);
});

test('manual repricing conflicts while a campaign is active; removed and awaiting are denied', async () => {
  const awaiting = await createListed('0.00', { listingState: 'awaiting_price' });
  const removed = await createListed('40.00', { listingState: 'removed' });
  const listed = await createListed('80.00');
  const sales = users.SALES_MANAGER;

  // An awaiting product has no positive price to quote: 0.00 is a malformed request.
  const zero = await request('POST', '/api/admin/catalog/discounts', sales, applyBody(awaiting));
  assert.equal(zero.status, 400);
  assert.equal((await zero.json()).code, 'INVALID_CAMPAIGN');
  for (const product of [awaiting, removed]) {
    const quoted = product.listingState === 'awaiting_price' ? '1.00' : product.price;
    const response = await request('POST', '/api/admin/catalog/discounts', sales,
      applyBody({ ...product, price: quoted }));
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'PRODUCT_NOT_DISCOUNTABLE');
  }

  await request('POST', '/api/admin/catalog/discounts', sales, applyBody(listed));
  const blocked = await request('PUT', `/api/admin/catalog/products/${listed.id}/price`, sales,
    { price: '70.00', previousPrice: '60.00' });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, 'PRODUCT_IN_ACTIVE_CAMPAIGN');
});

test('stale previousPrice and conflicting idempotency keys are rejected', async () => {
  const product = await createListed('60.00');
  const sales = users.SALES_MANAGER;
  const stale = await request('POST', '/api/admin/catalog/discounts', sales,
    { ...applyBody(product), products: [{ productId: product.id, previousPrice: '59.00' }] });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'STALE_PRICE');

  const key = randomUUID();
  await request('POST', '/api/admin/catalog/discounts', sales, applyBody(product, '10', key));
  const conflict = await request('POST', '/api/admin/catalog/discounts', sales,
    { ...applyBody(product, '15'), idempotencyKey: key });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, 'IDEMPOTENCY_CONFLICT');
});

test('cart validation returns current unit prices for re-quote', async () => {
  const product = await createListed('100.00');
  await request('POST', '/api/admin/catalog/discounts', users.SALES_MANAGER, applyBody(product));
  const response = await request('POST', '/api/cart/validate', null,
    { items: [{ productId: product.id, quantity: 1 }] });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items[0].unitPrice, '75.00');
});