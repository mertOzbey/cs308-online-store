import { test } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createTestApp } from './helpers/testApp.js';
import { createDatabaseClient, maintenanceClient } from '../src/db.js';
import { readAuthConfig } from '../src/authConfig.js';

const { db, url } = useTestDatabase();
const authConfig = readAuthConfig({ SESSION_TTL_SECONDS: '600' });
const password = randomUUID();

test('two buyers keep private invoices across an app and connection restart', async t => {
  const output = [];
  for (const level of ['log', 'error', 'warn']) {
    t.mock.method(console, level, (...args) => output.push(args.join(' ')));
  }
  async function start(client) {
    const server = createTestApp(client, { authConfig }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    t.after(() => { if (server.listening) server.close(); });
    return {
      port: server.address().port,
      stop: () => new Promise(resolve => server.close(resolve)),
      async request(path, cookie, body) {
        const response = await fetch(base + path, {
          method: body ? 'POST' : 'GET', body: JSON.stringify(body),
          headers: { Origin: authConfig.allowedOrigins[0], 'Content-Type': 'application/json', Cookie: cookie },
        });
        assert.equal(response.headers.get('cache-control'), 'no-store');
        return response;
      },
    };
  }
  const category = await db.category.create({ data: { name: 'Fixtures' } });
  const product = await db.product.create({ data: { name: 'Demo', model: 'Test', description: 'Synthetic',
    price: '10.00', stockQuantity: 2, categoryId: category.id, serialNumber: randomUUID(),
    warrantyStatus: 'Demo', distributorInformation: 'Demo' } });
  const app = await start(db);
  const invalid = await fetch('http://127.0.0.1:' + app.port + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get('cache-control'), 'no-store');
  const buyers = [];
  for (const name of ['FirstSynthetic', 'SecondSynthetic']) {
    const profile = { name, homeAddress: randomUUID(), taxId: randomUUID(),
      email: name.toLowerCase() + '@example.test', password };
    assert.equal((await app.request('/auth/register', '', profile)).status, 201);
    const login = await app.request('/auth/login', '', { email: profile.email, password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const checkout = { items: [{ productId: product.id, quantity: 1 }], idempotencyKey: randomUUID() };
    assert.equal((await app.request('/checkout', cookie, checkout)).status, 400);
    const response = await app.request('/checkout', cookie, { ...checkout, paymentToken: 'mock_approve' });
    assert.equal(response.status, 201);
    const { order } = await response.json();
    buyers.push({ cookie, profile, path: '/invoices/' + order.invoiceNumber });
  }
  await app.stop();
  const fresh = createDatabaseClient(url);
  const raw = maintenanceClient(url);
  t.after(async () => { await fresh.$disconnect(); await raw.$disconnect(); });
  const restarted = await start(fresh);
  const storage = JSON.stringify(await Promise.all([raw.user.findMany(), raw.order.findMany(),
    raw.authSession.findMany(), raw.invoiceEmailDelivery.findMany()]));
  for (const buyer of buyers) {
    const { path, cookie, profile } = buyer;
    const other = buyers.find(b => b !== buyer);
    const invoice = await restarted.request(path, cookie);
    assert.equal((await invoice.json()).customer.email, profile.email);
    const pdf = await restarted.request(path + '/pdf', cookie);
    assert.equal(pdf.status, 200);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    assert.equal((await restarted.request(path + '/pdf', other.cookie)).status, 404);
    for (const value of [...Object.values(profile), cookie.split('=')[1]]) {
      assert.ok(!storage.includes(value) && !output.join(' ').includes(value));
    }
  }
});
