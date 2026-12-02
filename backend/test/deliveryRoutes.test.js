import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { before, after, test } from 'node:test';
import { createApp } from '../src/app.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase();
const ORIGIN = 'http://localhost:5173';

let server;
let base;
let customer;
let manager;
let secondManager;
let product;

function request(method, path, user, body) {
  return fetch(base + path, {
    method,
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      ...(user ? { Cookie: user.cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function account(name, role = 'CUSTOMER') {
  const details = {
    name,
    email: `${randomUUID()}@example.test`,
    homeAddress: 'Test Street 10',
    taxId: 'demo-' + name,
    password: 'Delivery test passphrase',
  };

  const registration = await request(
    'POST', '/api/auth/register', null, details
  );

  assert.equal(registration.status, 201);

  const login = await request(
    'POST', '/api/auth/login', null,
    {
      email: details.email,
      password: details.password,
    }
  );

  assert.equal(login.status, 200);

  const user = {
    id: (await login.json()).user.id,
    cookie: login.headers.get('set-cookie').split(';')[0],
  };

  if (role !== 'CUSTOMER') {
    await db.user.update({
      where: { id: user.id },
      data: { role },
    });
  }

  return user;
}

async function purchase() {
  return confirmApprovedOrder(db, {
    customerId: customer.id,
    idempotencyKey: randomUUID(),
    payment: { status: 'approved' },
    quote: { amount: '40.00', currency: 'TRY' },
    items: [{ productId: product.id, quantity: 2 }],
  });
}

function update(user, id, status) {
  return request(
    'PATCH',
    `/api/deliveries/${id}/status`,
    user,
    { status }
  );
}

before(async () => {
  server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;

  customer = await account('Customer');
  manager = await account('Manager', 'PRODUCT_MANAGER');
  secondManager = await account(
    'SecondManager', 'PRODUCT_MANAGER'
  );

  product = await db.product.create({
    data: {
      name: 'Test Lipstick',
      price: '20.00',
      stockQuantity: 100,
      model: 'TL01',
      serialNumber: randomUUID(),
      description: 'Delivery test product',
      warrantyStatus: 'None',
      distributorInformation: 'Sulina',
      category: { create: { name: 'Test Makeup' } },
    },
  });
});

after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

test('manager can list delivery address and items', async () => {
  const order = await purchase();
  const response = await request(
    'GET', '/api/deliveries', manager
  );

  assert.equal(response.status, 200);

  const deliveries = await response.json();
  const delivery = deliveries.find(
    item => item.orderId === order.id
  );

  assert.ok(delivery);
  assert.equal(delivery.deliveryAddress, 'Test Street 10');
  assert.equal(delivery.items[0].name, 'Test Lipstick');
  assert.equal(delivery.items[0].quantity, 2);
});

test('customers cannot access or update deliveries', async () => {
  const order = await purchase();

  assert.equal(
    (await request('GET', '/api/deliveries', customer)).status,
    403
  );

  assert.equal(
    (await update(customer, order.id, 'in-transit')).status,
    403
  );

  assert.equal(
    (await request('GET', '/api/deliveries')).status,
    401
  );

  const saved = await db.order.findUnique({
    where: { id: order.id },
  });

  assert.equal(saved.status, 'processing');
});

test('valid transitions persist and appear in customer history', async () => {
  const order = await purchase();

  const first = await update(manager, order.id, 'in-transit');
  assert.equal(first.status, 200);
  assert.equal((await first.json()).status, 'in-transit');

  const history = await request(
    'GET', '/api/orders', customer
  );

  assert.equal(history.status, 200);
  const orders = await history.json();

  assert.equal(
    orders.find(item => item.orderId === order.id).status,
    'in-transit'
  );

  const second = await update(manager, order.id, 'delivered');
  assert.equal(second.status, 200);
  assert.equal((await second.json()).status, 'delivered');

  const saved = await db.order.findUnique({
    where: { id: order.id },
  });

  assert.equal(saved.status, 'delivered');
});

test('skipped and backward transitions are rejected', async () => {
  const order = await purchase();

  assert.equal(
    (await update(manager, order.id, 'delivered')).status,
    409
  );

  assert.equal(
    (await update(manager, order.id, 'in-transit')).status,
    200
  );

  assert.equal(
    (await update(manager, order.id, 'processing')).status,
    409
  );
});

test('concurrent manager requests produce one successful update', async () => {
  const order = await purchase();

  const results = await Promise.all([
    update(manager, order.id, 'in-transit'),
    update(secondManager, order.id, 'in-transit'),
  ]);

  assert.deepEqual(
    results.map(result => result.status).sort(),
    [200, 409]
  );

  const saved = await db.order.findUnique({
    where: { id: order.id },
  });

  assert.equal(saved.status, 'in_transit');
});
