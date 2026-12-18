import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const ORIGIN = config.allowedOrigins[0];
const users = {};
let server;
let base;
let category;

async function sessionFor(role) {
  const user = await db.user.create({ data: { name: role, email: `${randomUUID()}@example.test`,
    taxId: 'TEST', homeAddress: 'Test Street 37', passwordHash: 'test-only-hash', role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  return { id: user.id, cookie: `${config.cookieName}=${token}` };
}

function request(method, path, user, body, origin = ORIGIN) {
  return fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(user ? { Cookie: user.cookie } : {}) } });
}

const setPrice = (user, id, body, origin) => request('PUT', `/api/admin/catalog/products/${id}/price`, user, body, origin);

async function createProduct(overrides = {}) {
  return db.product.create({ data: { name: 'Rose Serum ' + randomUUID().slice(0, 6), model: 'RS-1',
    serialNumber: randomUUID(), description: 'Pricing test product', stockQuantity: 7, salesCount: 3,
    price: '0.00', listingState: 'awaiting_price', warrantyStatus: '24 months',
    distributorInformation: 'Sulina test distributor', categoryId: category.id, ...overrides } });
}

async function snapshot(id) {
  const product = await db.product.findUniqueOrThrow({ where: { id }, select: { name: true, model: true,
    serialNumber: true, description: true, stockQuantity: true, salesCount: true, categoryId: true,
    warrantyStatus: true, distributorInformation: true, price: true, listingState: true } });
  return { ...product, price: product.price.toFixed(2) };
}

async function setup() {
  category = await db.category.create({ data: { name: 'Pricing ' + randomUUID() } });
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) users[role] = await sessionFor(role);
  users.SECOND_SALES = await sessionFor('SALES_MANAGER');
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}

after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));

test('only sales managers can list priceable products and change prices', async () => {
  const product = await createProduct();
  const body = { price: '10.00', previousPrice: '0.00' };
  assert.equal((await request('GET', '/api/admin/catalog/pricing')).status, 401);
  assert.equal((await setPrice(null, product.id, body)).status, 401);
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT']) {
    const list = await request('GET', '/api/admin/catalog/pricing', users[role]);
    assert.equal(list.status, 403, role);
    assert.equal((await setPrice(users[role], product.id, body)).status, 403, role);
  }
  // Sales managers still cannot use product manager catalog operations.
  const sales = users.SALES_MANAGER;
  assert.equal((await request('GET', '/api/admin/catalog/products', sales)).status, 403);
  assert.equal((await request('POST', '/api/admin/catalog/products', sales, {})).status, 403);
  assert.equal((await request('PATCH', `/api/admin/catalog/products/${product.id}/stock`, sales,
    { stockQuantity: 1, previousQuantity: 7 })).status, 403);
  assert.equal((await request('DELETE', `/api/admin/catalog/products/${product.id}`, sales)).status, 403);
  assert.equal((await request('POST', '/api/admin/catalog/categories', sales, { name: 'Nope' })).status, 403);
  assert.equal((await setPrice(sales, product.id, body, 'https://attacker.example.test')).status, 403);
  const stored = await snapshot(product.id);
  assert.equal(stored.listingState, 'awaiting_price');
  assert.equal(stored.price, '0.00');
});

test('the pricing list shows listed and awaiting products with limited fields, never removed ones', async () => {
  const awaiting = await createProduct({ name: 'B awaiting' });
  const listed = await createProduct({ name: 'A listed', price: '45.50', listingState: 'listed' });
  const removed = await createProduct({ name: 'C removed', price: '9.99', listingState: 'removed' });
  const response = await request('GET', '/api/admin/catalog/pricing', users.SALES_MANAGER);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const rows = await response.json();
  const ids = rows.map(row => row.id);
  assert.ok(ids.includes(awaiting.id) && ids.includes(listed.id));
  assert.equal(ids.includes(removed.id), false);
  assert.ok(ids.indexOf(awaiting.id) < ids.indexOf(listed.id), 'awaiting products come first');
  const row = rows.find(entry => entry.id === listed.id);
  assert.deepEqual(row, { id: listed.id, name: 'A listed', model: 'RS-1', serialNumber: listed.serialNumber,
    price: '45.5', stockQuantity: 7, listingState: 'listed', category: { name: category.name } });
});

test('the first valid price publishes an awaiting product without touching other fields', async () => {
  const product = await createProduct();
  const before = await snapshot(product.id);
  assert.equal((await request('GET', '/api/products/' + product.id)).status, 404);
  const response = await setPrice(users.SALES_MANAGER, product.id, { price: '149.90', previousPrice: '0.00' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.listingState, 'listed');
  assert.equal(body.price, '149.9');
  assert.deepEqual(await snapshot(product.id), { ...before, price: '149.90', listingState: 'listed' });
  const storefront = await (await request('GET', '/api/products')).json();
  assert.equal(storefront.find(entry => entry.id === product.id).price, '149.9');

  const change = await setPrice(users.SALES_MANAGER, product.id, { price: '139', previousPrice: '149.90' });
  assert.equal(change.status, 200);
  assert.deepEqual(await snapshot(product.id), { ...before, price: '139.00', listingState: 'listed' });
});

test('invalid, malformed or oversized prices are rejected on the server', async () => {
  const product = await createProduct({ price: '20.00', listingState: 'listed' });
  const before = await snapshot(product.id);
  const invalid = ['0', '0.00', '-1', '-0.01', '1.234', '12345678901', '99999999999.99', ' 5', '5 ', '5,00',
    '1e3', 'NaN', 'Infinity', '', '.5', '5.', '0x10', 5, null, true, ['5'], { amount: '5' }];
  for (const price of invalid) {
    const response = await setPrice(users.SALES_MANAGER, product.id, { price, previousPrice: '20.00' });
    assert.equal(response.status, 400, JSON.stringify(price));
  }
  for (const body of [{ price: '25.00' }, { price: '25.00', previousPrice: '-1' }, { price: '25.00', previousPrice: 20 },
    { price: '25.00', previousPrice: '20.00', stockQuantity: 1 }, ['25.00']]) {
    assert.equal((await setPrice(users.SALES_MANAGER, product.id, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await setPrice(users.SALES_MANAGER, 'abc', { price: '25.00', previousPrice: '20.00' })).status, 400);
  assert.equal((await setPrice(users.SALES_MANAGER, 2147483000, { price: '25.00', previousPrice: '20.00' })).status, 404);
  const max = await setPrice(users.SALES_MANAGER, product.id, { price: '9999999999.99', previousPrice: '20.00' });
  assert.equal(max.status, 200);
  assert.deepEqual(await snapshot(product.id), { ...before, price: '9999999999.99' });
});

test('a removed product is never republished by setting a price', async () => {
  const product = await createProduct({ price: '30.00', listingState: 'removed' });
  for (const previousPrice of ['30.00', '0.00']) {
    const response = await setPrice(users.SALES_MANAGER, product.id, { price: '35.00', previousPrice });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'PRODUCT_REMOVED');
  }
  const stored = await snapshot(product.id);
  assert.equal(stored.listingState, 'removed');
  assert.equal(stored.price, '30.00');
  assert.equal((await request('GET', '/api/products/' + product.id)).status, 404);
});

test('concurrent or stale edits conflict instead of silently overwriting', async () => {
  const product = await createProduct({ price: '50.00', listingState: 'listed' });
  const results = await Promise.all([
    setPrice(users.SALES_MANAGER, product.id, { price: '55.00', previousPrice: '50.00' }),
    setPrice(users.SECOND_SALES, product.id, { price: '60.00', previousPrice: '50.00' }),
  ]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  const winner = await results.find(response => response.status === 200).json();
  const loser = await results.find(response => response.status === 409).json();
  assert.equal(loser.code, 'PRICE_CONFLICT');
  assert.equal(loser.product.price, winner.price);
  const saved = (await snapshot(product.id)).price;
  assert.ok(['55.00', '60.00'].includes(saved));
  assert.equal(Number(saved), Number(winner.price));

  const stale = await setPrice(users.SECOND_SALES, product.id, { price: '70.00', previousPrice: '50.00' });
  assert.equal(stale.status, 409);
  assert.equal((await snapshot(product.id)).price, saved);
});

test('past orders and invoices keep the paid price while checkout uses the new price', async () => {
  const product = await createProduct({ price: '12.34', listingState: 'listed', stockQuantity: 10, salesCount: 0 });
  const buyer = users.CUSTOMER;
  const checkout = () => request('POST', '/api/checkout', buyer,
    { idempotencyKey: randomUUID(), items: [{ productId: product.id, quantity: 2 }], paymentToken: 'mock_approve' });
  const first = await checkout();
  assert.equal(first.status, 201);
  const { order } = await first.json();
  assert.equal(order.total, '24.68');

  const change = await setPrice(users.SALES_MANAGER, product.id, { price: '20.00', previousPrice: '12.34' });
  assert.equal(change.status, 200);
  const stored = await snapshot(product.id);
  assert.equal(stored.stockQuantity, 8);
  assert.equal(stored.salesCount, 2);

  const savedItem = await db.orderItem.findUniqueOrThrow({ where: { orderId_productId: { orderId: order.orderId, productId: product.id } } });
  assert.equal(savedItem.unitPrice.toFixed(2), '12.34');
  const invoice = await (await request('GET', '/api/invoices/' + order.invoiceNumber, buyer)).json();
  assert.equal(invoice.total, order.total);
  assert.equal(invoice.items[0].unitPrice, order.items[0].unitPrice);
  const pdf = await request('GET', `/api/invoices/${order.invoiceNumber}/pdf`, buyer);
  assert.equal(pdf.status, 200);

  const storefront = await (await request('GET', '/api/products')).json();
  assert.equal(storefront.find(entry => entry.id === product.id).price, '20');
  const second = await checkout();
  assert.equal(second.status, 201);
  const next = await second.json();
  assert.equal(next.order.total, '40.00');
  assert.equal(next.order.items[0].unitPrice, '20.00');
});
