import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { readAuthConfig } from '../src/authConfig.js';
import { maintenanceClient } from '../src/db.js';
import { createSessionService } from '../src/sessions.js';
import { createTestApp } from './helpers/testApp.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase({ afterMigrate: setUp });
const authConfig = readAuthConfig({});
const sessions = createSessionService(db);
let server, base, buyer, rival, agent, otherAgent;

async function account(name, role) {
  const { id } = await db.user.create({ data: {
    name, role, email: name + '@example.test',
    taxId: 'Private tax ID', homeAddress: 'Private home', passwordHash: 'Private hash',
  } });
  const { token } = await sessions.issueSession(id);
  return { id, cookie: authConfig.cookieName + '=' + token };
}

async function product(name) {
  return db.product.create({ data: {
    name, price: '15.00', stockQuantity: 5, serialNumber: randomUUID(),
    model: 'Demo', description: 'Demo', warrantyStatus: 'Active',
    distributorInformation: 'Demo', category: { create: { name: randomUUID() } },
  } });
}

async function setUp() {
  buyer = await account('buyer', 'CUSTOMER');
  rival = await account('rival', 'CUSTOMER');
  agent = await account('agent', 'SUPPORT_AGENT');
  otherAgent = await account('other', 'SUPPORT_AGENT');
  server = createTestApp(db, { authConfig }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/support';
}
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function request(user, method, path, body, status = 200) {
  const response = await fetch(base + path, {
    method, headers: { Cookie: user.cookie, Origin: authConfig.allowedOrigins[0], 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.equal(response.status, status, result.error);
  return result;
}

async function start(user) {
  const { id } = await request(user, 'POST', '/conversations', { clientConversationId: randomUUID() }, 201);
  return '/conversations/' + id;
}

test('only the active claimant sees the owner profile, delivery state, order lines and favorites', async () => {
  const path = await start(buyer);
  const context = path + '/context';
  const lamp = await product('Lamp');
  const chair = await product('Private chair');
  for (const [user, item] of [[buyer, lamp], [rival, chair]]) {
    await db.favorite.create({ data: { customerId: user.id, productId: item.id } });
    await db.order.create({ data: {
      customerId: user.id, customerName: 'Private recipient', customerEmail: 'private@example.test',
      deliveryAddress: 'Private delivery', mockPaymentReference: 'Private reference',
      idempotencyKey: randomUUID(), invoiceNumber: randomUUID(), status: 'in_transit', total: '12.50',
      items: { create: { productId: item.id, name: 'Original ' + item.name, quantity: 1,
        unitPrice: '12.50', lineTotal: '12.50' } },
    } });
  }
  await request(agent, 'GET', context, undefined, 404);
  await request(agent, 'POST', path + '/claim', {});
  await request(otherAgent, 'GET', context, undefined, 404);
  await request(buyer, 'GET', context, undefined, 403);
  await request(agent, 'GET', context + '?customerId=' + rival.id, undefined, 400);
  const result = await request(agent, 'GET', context);
  const order = await db.order.findFirstOrThrow({ where: { customerId: buyer.id } });
  assert.ok(Number.isFinite(Date.parse(result.asOf)));
  assert.deepEqual(result, {
    source: 'store', asOf: result.asOf,
    customer: {
      profile: { id: buyer.id, name: 'buyer' }, cart: null,
      favorites: [{ productId: lamp.id, name: 'Lamp', unitPrice: '15.00' }],
      orders: [{ orderId: order.id, purchasedAt: order.purchasedAt.toISOString(), status: 'in-transit',
        items: [{ productId: lamp.id, name: 'Original Lamp', quantity: 1 }] }],
      hasMoreOrders: false, hasMoreFavorites: false,
    },
  });
  await db.order.update({ where: { id: order.id }, data: { status: 'delivered' } });
  assert.equal((await request(agent, 'GET', context)).customer.orders[0].status, 'delivered');
  await request(buyer, 'POST', path + '/close', {});
  await request(agent, 'GET', context, undefined, 409);
  await request(buyer, 'PUT', path + '/cart', { items: [] }, 409);
});

test('cart sync is private per conversation, uses live catalog prices and accepts an explicit empty cart', async t => {
  const path = await start(buyer);
  const cart = path + '/cart';
  const conversationId = Number(path.split('/').at(-1));
  const item = await product('Table');
  const line = { productId: item.id, quantity: 2 };
  const first = await request(buyer, 'PUT', cart, { items: [line] });
  assert.ok(Number.isFinite(Date.parse(first.updatedAt)));
  assert.deepEqual(first, { source: 'customer-local', updatedAt: first.updatedAt,
    items: [{ ...line, name: 'Table', unitPrice: '15.00' }] });
  const raw = maintenanceClient(url);
  t.after(() => raw.$disconnect());
  const saved = await raw.supportCart.findUniqueOrThrow({ where: { conversationId } });
  assert.match(saved.items, /^enc:v[0-9]+:/);
  assert.deepEqual((await db.supportCart.findUniqueOrThrow({ where: { conversationId } })).items, [line]);
  await request(agent, 'POST', path + '/claim', {});
  const getCart = async () => (await request(agent, 'GET', path + '/context')).customer.cart;
  assert.deepEqual(await getCart(), first);
  const another = await start(buyer);
  await request(agent, 'POST', another + '/claim', {});
  assert.equal((await request(agent, 'GET', another + '/context')).customer.cart, null);
  await db.product.update({ where: { id: item.id }, data: { price: '11.25', name: 'Oak table' } });
  assert.deepEqual(await getCart(), { ...first, items: [{ ...line, name: 'Oak table', unitPrice: '11.25' }] });
  await request(buyer, 'PUT', cart, { items: [{ ...line, quantity: 3 }] });
  assert.equal((await getCart()).items[0].quantity, 3);
  await db.product.update({ where: { id: item.id }, data: { listingState: 'removed' } });
  await request(buyer, 'PUT', cart, { items: [line] }, 400);
  assert.deepEqual((await getCart()).items, [{ ...line, quantity: 3, name: null, unitPrice: null }]);
  await request(buyer, 'PUT', cart, { items: [] });
  assert.deepEqual((await getCart()).items, []);
  assert.equal((await request(buyer, 'GET', path)).lastSequence, 0);
  assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 5);
  assert.equal(await db.orderItem.count({ where: { productId: item.id } }), 0);
});

test('only customer owners can submit a bounded cart and no client can select the account or pricing', async () => {
  const path = await start(buyer);
  const cart = path + '/cart';
  const item = await product('Desk');
  const line = { productId: item.id, quantity: 1 };
  await request(agent, 'POST', path + '/claim', {});
  await request(agent, 'PUT', cart, { items: [line] }, 403);
  await request(rival, 'PUT', cart, { items: [line] }, 404);
  await request(buyer, 'PUT', cart + '?actor=agent', { items: [] }, 400);
  for (const input of [
    { items: [], customerId: rival.id }, { items: null }, { items: [{ ...line, name: 'Fake' }] },
    { items: [{ ...line, unitPrice: '0.01' }] }, { items: [line, line] }, { items: Array(101).fill(line) },
    ...[0, -1, 1.5, 1000, '1'].map(quantity => ({ items: [{ ...line, quantity }] })),
    ...[0, -1, 1.5, 2147483647, 2147483648, '1'].map(productId => ({ items: [{ ...line, productId }] })),
  ]) await request(buyer, 'PUT', cart, input, 400);
  assert.equal((await request(agent, 'GET', path + '/context')).customer.cart, null);
});

test('guests have no linked customer or cart and role changes immediately block access', async () => {
  const identity = await fetch(base + '/identity', { method: 'POST', body: '{}',
    headers: { Origin: authConfig.allowedOrigins[0], 'Content-Type': 'application/json' } });
  const guest = { cookie: identity.headers.getSetCookie()[0].split(';')[0] };
  const path = await start(guest);
  await request(agent, 'POST', path + '/claim', {});
  const context = await request(agent, 'GET', path + '/context');
  assert.deepEqual(context, { asOf: context.asOf, source: 'guest', customer: null });
  await request(guest, 'PUT', path + '/cart', { items: [] }, 403);
  await request(buyer, 'PUT', path + '/cart', { items: [] }, 404);
  await request(guest, 'GET', path + '/context', undefined, 403);
  const owner = await account('former', 'CUSTOMER');
  const claimant = await account('claimant', 'SUPPORT_AGENT');
  const own = await start(owner);
  await request(claimant, 'POST', own + '/claim', {});
  await db.user.update({ where: { id: owner.id }, data: { role: 'PRODUCT_MANAGER' } });
  await request(claimant, 'GET', own + '/context', undefined, 404);
  await request(owner, 'PUT', own + '/cart', { items: [] }, 403);
  await db.user.update({ where: { id: claimant.id }, data: { role: 'SALES_MANAGER' } });
  await request(claimant, 'GET', own + '/context', undefined, 403);
});
