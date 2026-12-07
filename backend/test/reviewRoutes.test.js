import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { useTestDatabase } from './helpers/testDatabase.js';

// SCRUM-97 against the real contracts: session cookie (SCRUM-78), checkout orders (SCRUM-87/92)
// and the SCRUM-94 Rating/Comment schema with its delivery-eligibility query.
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

async function customer(name) {
  const account = {
    name, email: `${name.toLowerCase()}-${randomUUID()}@example.test`, homeAddress: name + ' Street 1',
    taxId: 'demo-' + name, password: 'Review test passphrase',
  };
  const post = (path, body) => fetch(base + '/api/auth/' + path, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await post('register', account)).status, 201);
  const login = await post('login', { email: account.email, password: account.password });
  assert.equal(login.status, 200);
  return { id: (await login.json()).user.id, cookie: login.headers.get('set-cookie').split(';')[0] };
}

async function product(name = 'Rose Parfum') {
  return db.product.create({ data: {
    name, price: '100.00', stockQuantity: 50, model: name, serialNumber: randomUUID(),
    description: name, warrantyStatus: 'None', distributorInformation: 'Sulina',
    category: { create: { name: randomUUID() } },
  } });
}

// A real approved checkout, then the delivery status a product manager would set.
async function purchase(buyer, item, status = 'delivered') {
  const order = await confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: '100.00', currency: 'TRY' }, items: [{ productId: item.id, quantity: 1 }],
  });
  if (status !== 'processing') await db.order.update({ where: { id: order.id }, data: { status } });
  return order;
}

function send(path, body, buyer, { origin = ORIGIN, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin) headers.Origin = origin;
  if (buyer) headers.Cookie = buyer.cookie;
  return fetch(base + path, { method: 'POST', headers, body: raw ?? JSON.stringify(body) });
}
const get = async (path) => (await fetch(base + path)).json();
const rows = async (item) => ({
  ratings: await db.rating.count({ where: { productId: item.id } }),
  comments: await db.comment.count({ where: { productId: item.id } }),
});

test('four stars and a comment on a delivered purchase update the average at once and keep the text hidden', async () => {
  const alice = await customer('Alice');
  const item = await product();
  await purchase(alice, item);

  const response = await send(`/api/products/${item.id}/reviews`, { rating: 4, comment: 'Lovely scent' }, alice);
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.rating, 4);
  assert.equal(body.comment.status, 'pending');
  assert.equal(body.comment.text, undefined);
  assert.deepEqual(body.ratingSummary, { average: 4, count: 1 });

  assert.deepEqual((await get(`/api/products/${item.id}`)).ratingSummary, { average: 4, count: 1 });
  assert.deepEqual(await get(`/api/products/${item.id}/comments`), []);
  const stored = await db.comment.findUniqueOrThrow({ where: { id: body.comment.id } });
  assert.equal(stored.status, 'pending');
  assert.equal(stored.text, 'Lovely scent');
  assert.equal(stored.customerId, alice.id);
});

test('clients can send the rating and the comment in separate requests', async () => {
  const alice = await customer('Alice');
  const item = await product();
  await purchase(alice, item);

  const rated = await send(`/api/products/${item.id}/ratings`, { rating: 5 }, alice);
  assert.equal(rated.status, 200);
  assert.deepEqual((await rated.json()).ratingSummary, { average: 5, count: 1 });
  const commented = await send(`/api/products/${item.id}/comments`, { comment: 'Great' }, alice);
  assert.equal(commented.status, 201);
  const body = await commented.json();
  assert.equal(body.rating, null);
  assert.deepEqual(body.ratingSummary, { average: 5, count: 1 });

  const ratingOnly = await send(`/api/products/${item.id}/reviews`, { rating: 3 }, alice);
  assert.equal(ratingOnly.status, 200);
  assert.equal((await ratingOnly.json()).comment, null);
  const commentOnly = await send(`/api/products/${item.id}/reviews`, { comment: 'Still great' }, alice);
  assert.equal(commentOnly.status, 201);
  assert.deepEqual(await rows(item), { ratings: 1, comments: 2 });

  for (const [path, payload] of [['ratings', { comment: 'x' }], ['comments', { rating: 4 }], ['reviews', {}]]) {
    assert.equal((await send(`/api/products/${item.id}/${path}`, payload, alice)).status, 400, path);
  }
});

test('the average uses each customer\'s current rating', async () => {
  const [alice, bob] = [await customer('Alice'), await customer('Bob')];
  const item = await product();
  await purchase(alice, item);
  await purchase(bob, item);
  await send(`/api/products/${item.id}/ratings`, { rating: 4 }, alice);
  await send(`/api/products/${item.id}/ratings`, { rating: 1 }, bob);
  assert.deepEqual((await get(`/api/products/${item.id}`)).ratingSummary, { average: 2.5, count: 2 });
  await send(`/api/products/${item.id}/ratings`, { rating: 5 }, alice);
  assert.deepEqual((await get(`/api/products/${item.id}`)).ratingSummary, { average: 3, count: 2 });

  const unrated = await product('Unrated');
  assert.deepEqual((await get(`/api/products/${unrated.id}`)).ratingSummary, { average: null, count: 0 });
});

test('purchases that are not delivered yet are rejected', async () => {
  const alice = await customer('Alice');
  const item = await product();
  const order = await purchase(alice, item, 'processing');
  for (const status of ['processing', 'in_transit']) {
    await db.order.update({ where: { id: order.id }, data: { status } });
    const response = await send(`/api/products/${item.id}/reviews`, { rating: 4, comment: 'Early' }, alice);
    assert.equal(response.status, 403, status);
    assert.deepEqual(await response.json(), { error: 'You can review only products delivered to you.' });
  }
  assert.deepEqual(await rows(item), { ratings: 0, comments: 0 });
});

test('another customer\'s delivered purchase does not allow a review', async () => {
  const [alice, bob] = [await customer('Alice'), await customer('Bob')];
  const item = await product();
  await purchase(alice, item);
  const other = await product('Other');
  await purchase(bob, other);

  assert.equal((await send(`/api/products/${item.id}/reviews`, { rating: 5 }, bob)).status, 403);
  assert.equal((await send(`/api/products/${item.id}/comments`, { comment: 'Fake' }, bob)).status, 403);
  // An identity in the body is refused; the session decides who is reviewing.
  assert.equal((await send(`/api/products/${item.id}/reviews`, { rating: 5, customerId: alice.id }, bob)).status, 400);
  assert.deepEqual(await rows(item), { ratings: 0, comments: 0 });
});

test('ratings outside 1 to 5 or not integers are rejected without writing', async () => {
  const alice = await customer('Alice');
  const item = await product();
  await purchase(alice, item);
  for (const rating of [0, 6, -3, 4.5, '4', null, true]) {
    const response = await send(`/api/products/${item.id}/reviews`, { rating, comment: 'Text' }, alice);
    assert.equal(response.status, 400, String(rating));
    assert.deepEqual(await response.json(), { error: 'rating must be an integer from 1 to 5.' });
  }
  assert.equal((await send(`/api/products/${item.id}/reviews`, null, alice, { raw: '{"rating":' })).status, 400);
  assert.deepEqual(await rows(item), { ratings: 0, comments: 0 });
});

test('submissions need a customer session from a trusted origin', async () => {
  const alice = await customer('Alice');
  const item = await product();
  await purchase(alice, item);
  const path = `/api/products/${item.id}/reviews`;
  assert.equal((await send(path, { rating: 5 })).status, 401);
  assert.equal((await send(path, { rating: 5 }, { cookie: 'sulina_session=' + 'a'.repeat(43) })).status, 401);
  assert.equal((await send(path, { rating: 5 }, alice, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await send(path, { rating: 5 }, alice, { origin: null })).status, 403);

  await db.user.update({ where: { id: alice.id }, data: { role: 'PRODUCT_MANAGER' } });
  assert.equal((await send(path, { rating: 5 }, alice)).status, 403);
  assert.deepEqual(await rows(item), { ratings: 0, comments: 0 });
});

test('public comment queries return approved comments only', async () => {
  const alice = await customer('Alice');
  const item = await product();
  await purchase(alice, item);
  const ids = [];
  for (const comment of ['Approved one', 'Still pending', 'Rejected one', 'Approved two']) {
    ids.push((await (await send(`/api/products/${item.id}/comments`, { comment }, alice)).json()).comment.id);
  }
  await db.comment.updateMany({ where: { id: { in: [ids[0], ids[3]] } }, data: { status: 'approved' } });
  await db.comment.update({ where: { id: ids[2] }, data: { status: 'rejected' } });

  const comments = await get(`/api/products/${item.id}/comments`);
  assert.deepEqual(comments.map(comment => comment.text).sort(), ['Approved one', 'Approved two']);
  assert.deepEqual(Object.keys(comments[0]).sort(), ['createdAt', 'id', 'text']);
});

test('unknown products answer 404', async () => {
  const alice = await customer('Alice');
  for (const id of ['999999', 'abc', '0']) {
    assert.equal((await fetch(`${base}/api/products/${id}`)).status, 404, id);
    assert.equal((await fetch(`${base}/api/products/${id}/comments`)).status, 404, id);
    assert.equal((await send(`/api/products/${id}/reviews`, { rating: 4 }, alice)).status, 404, id);
  }
});

test('the product read keeps its catalog fields and adds the rating summary', async () => {
  const item = await product('Detail');
  const detail = await get(`/api/products/${item.id}`);
  assert.equal(detail.id, item.id);
  assert.equal(detail.price, '100');
  assert.equal(typeof detail.category.name, 'string');
  assert.deepEqual(detail.ratingSummary, { average: null, count: 0 });
  // The catalog list contract is unchanged.
  const list = await get('/api/products');
  assert.equal(list.find(product => product.id === item.id).ratingSummary, undefined);
});
