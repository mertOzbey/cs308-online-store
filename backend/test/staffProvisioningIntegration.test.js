import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createTestApp } from './helpers/testApp.js';
import { provisionStaffAccount, STAFF_ROLES } from '../src/staffAccounts.js';
import { createSessionService } from '../src/sessions.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createUserRepository } from '../src/users.js';
import { hashPassword, verifyPassword } from '../src/passwords.js';

const { db, url } = useTestDatabase();

test('operator CLI, persisted staff accounts and actual API role boundaries compose safely', async t => {
  const password = 'Isolated staff test password';
  const customer = await createUserRepository(db).createCustomer({ name: 'Test customer',
    email: 'customer@example.test', taxId: 'TEST', homeAddress: 'Test street' }, await hashPassword(password));
  const users = [customer];
  for (const role of STAFF_ROLES) {
    const email = role.toLowerCase() + '@example.test';
    const results = await Promise.all([
      provisionStaffAccount(db, { role, email, password }),
      provisionStaffAccount(db, { role, email, password }),
    ]);
    assert.equal(results.filter(result => result.created).length, 1);
    users.push(results[0].user);
    const stored = await db.user.findUniqueOrThrow({ where: { email } });
    assert.ok(await verifyPassword(stored.passwordHash, password));
    assert.equal(results[0].user.passwordHash, undefined);
    await assert.rejects(provisionStaffAccount(db, { role: role === 'SALES_MANAGER' ? 'SUPPORT_AGENT' : 'SALES_MANAGER', email }), /another role/);
    assert.deepEqual(await db.user.findUnique({ where: { email } }), stored);
  }
  await assert.rejects(provisionStaffAccount(db, { role: 'SALES_MANAGER', email: customer.email }), /another role/);

  function cli(script, env) {
    return execFileSync(process.execPath, ['scripts/' + script], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  const env = { STAFF_ROLE: 'SUPPORT_AGENT', STAFF_EMAIL: 'cli@example.test', STAFF_PASSWORD: password };
  assert.match(cli('create-staff.js', env), /Staff account created/);
  const before = await db.user.findUniqueOrThrow({ where: { email: env.STAFF_EMAIL } });
  assert.match(cli('create-staff.js', { ...env, STAFF_PASSWORD: 'A different test password' }), /preserved/);
  assert.deepEqual(await db.user.findUnique({ where: { email: env.STAFF_EMAIL } }), before);
  assert.throws(() => cli('create-staff.js', { ...env, STAFF_ROLE: 'CUSTOMER' }));
  assert.match(cli('create-admin.js', { ADMIN_EMAIL: 'legacy@example.test', ADMIN_PASSWORD: password }), /PRODUCT_MANAGER/);
  assert.match(cli('create-admin.js', { ADMIN_EMAIL: 'legacy@example.test', ADMIN_PASSWORD: password }), /preserved/);

  const config = readAuthConfig({});
  const server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const sessions = createSessionService(db);
  async function request(path, token, method = 'GET') {
    return fetch(base + path, { method, headers: { Origin: config.allowedOrigins[0],
      ...(token ? { Cookie: config.cookieName + '=' + token } : {}),
      'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) });
  }
  assert.equal((await request('/api/admin/catalog/products')).status, 401);
  for (const user of users) {
    const { token } = await sessions.issueSession(user.id);
    const me = await (await request('/api/auth/me', token)).json();
    assert.equal(me.user.role, user.role);
    assert.equal(me.user.passwordHash, undefined);
    assert.equal((await request('/api/admin/catalog/products', token)).status,
      user.role === 'PRODUCT_MANAGER' ? 200 : 403);
    assert.equal((await request('/api/admin/catalog/products/1/price', token, 'PUT')).status,
      user.role === 'SALES_MANAGER' ? 400 : 403);
    assert.equal((await request('/api/checkout', token, 'POST')).status,
      user.role === 'CUSTOMER' ? 400 : 403);
    if (user.role !== 'CUSTOMER') {
      await db.user.update({ where: { id: user.id }, data: { role: 'CUSTOMER' } });
      assert.equal((await request('/api/admin/catalog/products', token)).status, 403);
      assert.equal((await request('/api/admin/catalog/products/1/price', token, 'PUT')).status, 403);
      assert.equal((await (await request('/api/auth/me', token)).json()).user.role, 'CUSTOMER');
    }
  }
});
