import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { useTestDatabase } from './helpers/testDatabase.js';

// SCRUM-101 against the real contracts: session cookie and requireRoles (SCRUM-78),
// comments created through the SCRUM-97 endpoint, and the SCRUM-94 Comment schema.
const { db } = useTestDatabase();
const ORIGIN = 'http://localhost:5173';
let server;
let base;

before(async () => {
  server = createTestApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

// Registration always creates customers; staff roles are assigned in the database.
async function account(name, role = 'CUSTOMER') {
  const details = {
    name, email: `${name.toLowerCase()}-${randomUUID()}@example.test`, homeAddress: name + ' Street 1',
    taxId: 'demo-' + name, password: 'Moderation test passphrase',
  };
  const post = (path, body) => fetch(base + '/api/auth/' + path, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await post('register', details)).status, 201);
  const login = await post('login', { email: details.email, password: details.password });
  const user = { id: (await login.json()).user.id, cookie: login.headers.get('set-cookie').split(';')[0] };
  if (role !== 'CUSTOMER') await db.user.update({ where: { id: user.id }, data: { role } });
  return user;
}

async function deliveredProduct(buyer, name = 'Amber Night') {
  const product = await db.product.create({ data: {
    name, price: '250.00', stockQuantity: 20, model: name + ' 50ml', serialNumber: randomUUID(),
    description: name, warrantyStatus: 'None', distributorInformation: 'Sulina',
    category: { create: { name: randomUUID() } },
  } });
  const order = await confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: '250.00', currency: 'TRY' }, items: [{ productId: product.id, quantity: 1 }],
  });
  await db.order.update({ where: { id: order.id }, data: { status: 'delivered' } });
  return product;
}

function request(method, path, user, { origin = ORIGIN, body } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (user) headers.Cookie = user.cookie;
  if (body) headers['Content-Type'] = 'application/json';
  return fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
}
const queue = (user) => request('GET', '/api/moderation/comments', user);
const decide = (user, id, action, options) => request('POST', `/api/moderation/comments/${id}/${action}`, user, options);

// Two comments and a 4-star rating from a customer, through the real SCRUM-97 endpoint.
async function reviewedProduct() {
  const customer = await account('Ayse');
  const product = await deliveredProduct(customer);
  const send = (body) => request('POST', `/api/products/${product.id}/reviews`, customer, { body });
  const first = await (await send({ rating: 4, comment: 'Warm and long lasting' })).json();
  const second = await (await send({ comment: 'Bottle arrived scratched' })).json();
  return { customer, product, ids: [first.comment.id, second.comment.id] };
}

test('the pending queue returns product information and comment text to product managers', async () => {
  const manager = await account('Murat', 'PRODUCT_MANAGER');
  const { product, ids } = await reviewedProduct();
  const response = await queue(manager);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const pending = (await response.json()).filter(comment => ids.includes(comment.id));
  assert.deepEqual(pending.map(comment => comment.text), ['Warm and long lasting', 'Bottle arrived scratched']);
  assert.deepEqual(pending[0].product, { id: product.id, name: 'Amber Night', model: 'Amber Night 50ml' });
  assert.equal(pending[0].status, 'pending');
  assert.equal(typeof pending[0].createdAt, 'string');
});

test('approving one comment and rejecting the other shows only the approved one publicly', async () => {
  const manager = await account('Murat', 'PRODUCT_MANAGER');
  const { product, ids: [keep, drop] } = await reviewedProduct();
  const before = await (await fetch(`${base}/api/products/${product.id}`)).json();

  const approved = await decide(manager, keep, 'approve');
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).status, 'approved');
  const rejected = await decide(manager, drop, 'reject');
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).status, 'rejected');

  const publicComments = await (await fetch(`${base}/api/products/${product.id}/comments`)).json();
  assert.deepEqual(publicComments.map(comment => comment.text), ['Warm and long lasting']);
  // Decisions are stored and both comments leave the queue.
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id: keep } })).status, 'approved');
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id: drop } })).status, 'rejected');
  const remaining = (await (await queue(manager)).json()).map(comment => comment.id);
  assert.ok(!remaining.includes(keep) && !remaining.includes(drop));
  // Moderation does not touch ratings.
  const afterRead = await (await fetch(`${base}/api/products/${product.id}`)).json();
  assert.deepEqual(before.ratingSummary, { average: 4, count: 1 });
  assert.deepEqual(afterRead.ratingSummary, before.ratingSummary);
});

test('customers and other staff roles cannot see the queue or decide', async () => {
  const { customer, ids: [id] } = await reviewedProduct();
  const others = [customer, await account('Selin', 'SALES_MANAGER'), await account('Deniz', 'SUPPORT_AGENT')];
  for (const user of others) {
    assert.equal((await queue(user)).status, 403);
    assert.equal((await decide(user, id, 'approve')).status, 403);
    assert.equal((await decide(user, id, 'reject')).status, 403);
  }
  assert.equal((await queue()).status, 401);
  assert.equal((await decide(undefined, id, 'approve')).status, 401);
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id } })).status, 'pending');
});

test('a product manager who loses the role loses access on the next request', async () => {
  const manager = await account('Murat', 'PRODUCT_MANAGER');
  assert.equal((await queue(manager)).status, 200);
  await db.user.update({ where: { id: manager.id }, data: { role: 'CUSTOMER' } });
  assert.equal((await queue(manager)).status, 403);
});

test('decisions need a trusted origin, an existing pending comment and are final', async () => {
  const manager = await account('Murat', 'PRODUCT_MANAGER');
  const { ids: [id, other] } = await reviewedProduct();
  assert.equal((await decide(manager, id, 'approve', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await decide(manager, id, 'approve', { origin: null })).status, 403);
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id } })).status, 'pending');

  assert.equal((await decide(manager, id, 'approve')).status, 200);
  const again = await decide(manager, id, 'reject');
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { error: 'Comment is already approved.' });
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id } })).status, 'approved');

  for (const bad of ['999999999', 'abc', '0']) {
    assert.equal((await decide(manager, bad, 'approve')).status, 404, bad);
  }
  assert.equal((await decide(manager, other, 'delete')).status, 404);
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id: other } })).status, 'pending');
});

test('two managers deciding the same comment at once produce one decision', async () => {
  const [first, second] = [await account('Murat', 'PRODUCT_MANAGER'), await account('Ece', 'PRODUCT_MANAGER')];
  const { ids: [id] } = await reviewedProduct();
  const results = await Promise.all([decide(first, id, 'approve'), decide(second, id, 'reject')]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  const winner = await results.find(response => response.status === 200).json();
  assert.equal((await db.comment.findUniqueOrThrow({ where: { id } })).status, winner.status);
});
