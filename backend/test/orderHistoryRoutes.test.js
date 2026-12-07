import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { before, after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase();
let server;
let base;
let alice;
let bob;
let product;
let first;

async function customer(name) {
  const account = {
    name, email: name.toLowerCase() + '@example.test', homeAddress: name + ' Street 10',
    taxId: 'demo-' + name, password: 'Demo purchase passphrase',
  };
  const post = (path, body) => fetch(base + '/api/auth/' + path, {
    method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal((await post('register', account)).status, 201);
  const login = await post('login', { email: account.email, password: account.password });
  assert.equal(login.status, 200);
  return { id: (await login.json()).user.id, cookie: login.headers.get('set-cookie').split(';')[0] };
}

function purchase(buyer) {
  return confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: '21.00', currency: 'TRY' }, items: [{ productId: product.id, quantity: 2 }],
  });
}

before(async () => {
  server = createTestApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  alice = await customer('Alice');
  bob = await customer('Bob');
  product = await db.product.create({ data: {
    name: 'Lamp', price: '10.50', stockQuantity: 20, model: 'L', serialNumber: 'lamp-1',
    description: 'Desk lamp', warrantyStatus: 'Active', distributorInformation: 'Sulina',
    category: { create: { name: 'Lighting' } },
  } });
  first = await purchase(alice);
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

function get(path, buyer) {
  return fetch(base + path, { headers: buyer ? { Cookie: buyer.cookie } : {} });
}

test('all customer order and invoice endpoints require a session', async () => {
  for (const path of ['/api/orders', '/api/orders/' + first.id,
    '/api/invoices/' + first.invoiceNumber, '/api/invoices/' + first.invoiceNumber + '/pdf']) {
    const response = await get(path);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Authentication required.' });
  }
});

test('history, detail and invoices follow session ownership and purchase snapshots', async () => {
  const empty = await get('/api/orders?customerId=' + alice.id, bob);
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), []);
  const second = await purchase(alice);
  const other = await purchase(bob);
  await db.product.update({ where: { id: product.id }, data: { name: 'New name', price: '99.99' } });
  await db.order.update({ where: { id: first.id }, data: { status: 'in_transit' } });
  const history = await get('/api/orders?customerId=' + bob.id, alice);
  assert.equal(history.status, 200);
  assert.equal(history.headers.get('cache-control'), 'no-store');
  const orders = await history.json();
  assert.deepEqual(orders.map(order => order.orderId), [second.id, first.id]);
  const snapshot = {
    orderId: first.id, customerId: alice.id, purchasedAt: first.purchasedAt.toISOString(),
    status: 'in-transit', currency: 'TRY', total: '21.00', invoiceNumber: first.invoiceNumber,
    invoiceUrl: '/api/invoices/' + first.invoiceNumber,
    items: [{ productId: product.id, name: 'Lamp', quantity: 2, unitPrice: '10.50', lineTotal: '21.00' }],
  };
  assert.deepEqual(orders[1], snapshot);
  const detail = await get('/api/orders/' + first.id, alice);
  assert.equal(detail.status, 200);
  assert.deepEqual(await detail.json(), snapshot);
  for (const [buyer, order, name] of [[alice, first, 'Alice'], [bob, other, 'Bob']]) {
    const invoice = await get('/api/invoices/' + order.invoiceNumber, buyer);
    assert.equal(invoice.status, 200);
    const data = await invoice.json();
    assert.equal(data.orderId, order.id);
    assert.equal(data.customer.deliveryAddress, name + ' Street 10');
    assert.deepEqual(data.items, snapshot.items);
    assert.equal(data.total, snapshot.total);
  }
  const pdf = await get(snapshot.invoiceUrl + '/pdf', alice);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');

  for (const [foreign, missing] of [
    ['/api/orders/' + first.id, '/api/orders/2147483647'],
    [snapshot.invoiceUrl, '/api/invoices/missing'],
    [snapshot.invoiceUrl + '/pdf', '/api/invoices/missing/pdf'],
  ]) {
    const denied = await get(foreign + '?customerId=' + alice.id, bob);
    const absent = await get(missing, bob);
    assert.equal(denied.status, 404);
    assert.equal(absent.status, 404);
    assert.deepEqual(await denied.json(), await absent.json());
  }
});
