import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createSessionService } from '../src/sessions.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ APP_ORIGIN: 'http://localhost:5173' });
const sessions = createSessionService(db);
let server, base, product, alice, bob, staff;

async function account(name, role) {
  const user = await db.user.create({ data: {
    name, email: name + '@example.test', taxId: name, homeAddress: name, passwordHash: 'unused', role,
  } });
  return (await sessions.issueSession(user.id)).token;
}

function request(method, suffix = '', token, origin = config.allowedOrigins[0]) {
  const headers = { Origin: origin };
  if (token) headers.Cookie = config.cookieName + '=' + token;
  return fetch(base + '/api/favorites' + suffix, { method, headers });
}

async function setup() {
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  alice = await account('alice', 'CUSTOMER');
  bob = await account('bob', 'CUSTOMER');
  staff = await account('staff', 'PRODUCT_MANAGER');
  product = await db.product.create({ data: {
    name: 'Lamp', model: 'Desk', price: '10.00', stockQuantity: 3, serialNumber: 'demo',
    description: 'Desk lamp', warrantyStatus: 'Active', distributorInformation: 'Sulina',
    category: { create: { name: 'Lighting' } },
  } });
}

after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

test('favorites require a customer session and trusted writes', async () => {
  for (const [method, suffix] of [['GET', ''], ['PUT', '/' + product.id], ['DELETE', '/' + product.id]]) {
    assert.equal((await request(method, suffix)).status, 401);
    assert.equal((await request(method, suffix, staff)).status, 403);
  }
  assert.equal((await request('PUT', '/' + product.id, alice, 'https://other.example')).status, 403);
  assert.equal((await request('PUT', '/0', alice)).status, 400);
  assert.equal((await request('PUT', '/2147483647', alice)).status, 404);
});

test('concurrent saves produce one favorite with live catalog data, private to its customer', async () => {
  const path = '/' + product.id;
  const saves = await Promise.all([request('PUT', path, alice), request('PUT', path, alice)]);
  assert.deepEqual(saves.map(r => r.status), [204, 204]);
  assert.deepEqual(await (await request('GET', '', bob)).json(), []);
  assert.equal((await request('DELETE', path, bob)).status, 204);
  await db.product.update({ where: { id: product.id }, data: { price: '22.50', stockQuantity: 0 } });
  const response = await request('GET', '', alice);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const items = await response.json();
  assert.deepEqual(items.map(p => [p.id, Number(p.price), p.stockQuantity]), [[product.id, 22.5, 0]]);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await request('DELETE', path, alice)).status, 204);
  assert.deepEqual(await (await request('GET', '', alice)).json(), []);
});
