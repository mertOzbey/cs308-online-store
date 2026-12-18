import assert from 'node:assert/strict';
import { test } from 'node:test';
import { provisionStaffAccount, STAFF_ROLES } from '../src/staffAccounts.js';
import { verifyPassword } from '../src/passwords.js';
import { runStaffCli } from '../scripts/staff-cli.js';

function store() {
  const rows = new Map();
  const safe = ({ passwordHash, ...user }) => user;
  return { rows, user: {
    async findUnique({ where }) { return rows.has(where.email) ? safe(rows.get(where.email)) : null; },
    async create({ data }) {
      if (rows.has(data.email)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
      const row = { id: rows.size + 1, ...data };
      rows.set(data.email, row);
      return safe(row);
    },
  } };
}

test('all staff roles use normalized emails and Argon2id without returning stored credentials', async () => {
  const db = store();
  for (const role of STAFF_ROLES) {
    const result = await provisionStaffAccount(db, { role, email: ` ${role}@Example.Test `, password: 'Test staff password 2026' });
    assert.equal(result.created, true);
    assert.equal(result.user.email, role.toLowerCase() + '@example.test');
    assert.equal(result.user.role, role);
    assert.equal(result.user.passwordHash, undefined);
    assert.equal(result.generatedPassword, undefined);
    const hash = db.rows.get(result.user.email).passwordHash;
    assert.match(hash, /^\$argon2id\$/);
    assert.ok(await verifyPassword(hash, 'Test staff password 2026'));
  }
});

test('invalid roles, email and passwords cannot create staff or customers', async () => {
  const db = store();
  for (const role of [undefined, 'CUSTOMER', 'ADMIN', 'sales_manager', '__proto__']) {
    await assert.rejects(provisionStaffAccount(db, { role, email: 'staff@example.test' }));
  }
  await assert.rejects(provisionStaffAccount(db, { role: 'SALES_MANAGER', email: 'invalid' }));
  await assert.rejects(provisionStaffAccount(db, { role: 'SALES_MANAGER', email: 's@example.test', password: 'short' }));
  assert.equal(db.rows.size, 0);
});

test('repeat and conflicting role provisioning preserve every existing field', async () => {
  const db = store();
  const options = { role: 'SUPPORT_AGENT', email: 'support@example.test' };
  const first = await provisionStaffAccount(db, options);
  assert.ok(first.generatedPassword.length >= 32);
  assert.ok(await verifyPassword(db.rows.get(options.email).passwordHash, first.generatedPassword));
  const before = structuredClone(db.rows.get(options.email));
  const repeat = await provisionStaffAccount(db, { ...options, password: 'Different password 2026' });
  assert.equal(repeat.created, false);
  assert.equal(repeat.generatedPassword, undefined);
  await assert.rejects(provisionStaffAccount(db, { ...options, role: 'PRODUCT_MANAGER' }), /another role/);
  db.rows.get(options.email).role = 'CUSTOMER';
  await assert.rejects(provisionStaffAccount(db, options), /another role/);
  db.rows.get(options.email).role = before.role;
  assert.deepEqual(db.rows.get(options.email), before);
});

test('concurrent provisioners create once and reveal only the winning generated password', async () => {
  const db = store();
  const options = { role: 'SALES_MANAGER', email: 'sales@example.test' };
  const results = await Promise.all([provisionStaffAccount(db, options), provisionStaffAccount(db, options)]);
  assert.equal(db.rows.size, 1);
  assert.equal(results.filter(result => result.created).length, 1);
  assert.equal(results.filter(result => result.generatedPassword).length, 1);
});

test('CLI prints a generated secret once, never prints supplied passwords or database errors', async () => {
  const db = store();
  const output = [], errors = [];
  const args = { role: 'PRODUCT_MANAGER', email: 'manager@example.test' };
  const run = opts => runStaffCli(db, opts, text => output.push(text), text => errors.push(text));
  assert.equal(await run(args), 0);
  assert.equal(output.filter(line => line.startsWith('Generated password')).length, 1);
  output.length = 0;
  assert.equal(await run(args), 0);
  assert.equal(output.some(line => line.includes('Generated password')), false);
  const password = 'Supplied test password 2026';
  assert.equal(await run({ ...args, email: 'other@example.test', password }), 0);
  assert.ok(output.every(line => !line.includes(password)));
  db.user.findUnique = async () => { throw new Error('secret database connection detail'); };
  assert.equal(await run(args), 1);
  assert.deepEqual(errors, ['Staff provisioning failed. Check database access and retry.']);
});
