import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
import batchB from '../prisma/catalog-metadata/batch-b.json' with { type: 'json' };
import { useTestDatabase } from './helpers/testDatabase.js';
import { createTestApp } from './helpers/testApp.js';

const { db, url } = useTestDatabase();
function run(script, ...args) {
  return execFileSync(process.execPath, ['scripts/' + script, ...args], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const sync = (...args) => JSON.parse(run('sync-catalog-metadata.js', ...args));
const unknown = 'Not specified';
const rows = [...batchA, ...batchB];
const warranties = rows.filter(row => row.warrantyStatus);
const distributors = rows.filter(row => row.distributorInformation);
const where = row => ({ serialNumber: row.serialNumber });

test('fresh seed and safe upgrade of an existing catalog, including detail API and rollback', async t => {
  run('seed-store-catalog.js');
  const fresh = sync();
  assert.equal(fresh.mode, 'dry-run');
  assert.equal(fresh.examined, 140);
  assert.equal(fresh.currentFields, 280);
  assert.deepEqual(fresh.provenance, { verified: 10, demo: 270, unresolved: 0 });
  assert.equal(fresh.changes.length, 0);
  assert.equal(fresh.unresolved.length, 0);
  assert.equal(fresh.researchUnresolved.length, 140);
  for (const [field, count] of [['warrantyStatus', 137], ['distributorInformation', 133]]) {
    assert.equal(fresh.researchUnresolved.filter(row => row.fields.includes(field)).length, count);
  }
  // Simulate the old seed and subsequent edits by the store.
  await db.product.updateMany({ data: { warrantyStatus: unknown, distributorInformation: unknown } });
  const product = await db.product.update({ where: where(warranties[0]),
    data: { price: '317.43', salesCount: 12, stockQuantity: 4, distributorInformation: 'Shop entry' } });
  const manual = 'Warranty entered by the store';
  await db.product.update({ where: where(warranties[1]), data: { warrantyStatus: manual } });
  await db.product.delete({ where: where(warranties[2]) });
  const customer = await db.user.create({ data: { name: 'Buyer', email: 'buyer@example.com',
    taxId: '12345', homeAddress: 'Test address', passwordHash: 'unused' } });
  const order = await db.order.create({ data: { customerId: customer.id, idempotencyKey: randomUUID(),
    invoiceNumber: 'metadata-test', customerName: customer.name, customerEmail: customer.email,
    deliveryAddress: customer.homeAddress, total: product.price, items: { create: {
      productId: product.id, name: product.name, quantity: 1, unitPrice: product.price, lineTotal: product.price,
    } } }, include: { items: true } });

  const preview = sync('--dry-run');
  assert.equal(preview.changes.length, 276);
  assert.equal(preview.appliedFields, 0);
  assert.deepEqual(preview.missingSerials, [warranties[2].serialNumber]);
  assert.equal(preview.conflicts.length, 2);
  assert.ok(preview.conflicts.some(conflict => conflict.serialNumber === warranties[1].serialNumber &&
    conflict.field === 'warrantyStatus' && conflict.existing === manual));
  assert.ok(preview.conflicts.some(conflict => conflict.serialNumber === warranties[0].serialNumber &&
    conflict.field === 'distributorInformation' && conflict.existing === 'Shop entry'));
  assert.deepEqual(await db.product.findUnique({ where: where(warranties[0]) }), product);

  // Fail in batch B after earlier batch-A updates, proving rollback of the entire transaction.
  const schema = new URL(url).searchParams.get('schema');
  assert.match(schema, /^cs308_test_[a-f0-9]+$/);
  const table = '"' + schema + '"."Product"';
  const failureSerial = distributors[0].serialNumber;
  assert.match(failureSerial, /^SUL-GR-[0-9]+$/);
  await db.$executeRawUnsafe('ALTER TABLE ' + table +
    ' ADD CONSTRAINT simulate_failure CHECK ("serialNumber" <> ' +
    "'" + failureSerial + "'" + ' OR "distributorInformation" IN (\'Not specified\', \'Shop entry\'))');
  assert.throws(() => sync('--apply'), /simulate_failure/);
  assert.deepEqual(sync().changes, preview.changes);
  await db.$executeRawUnsafe('ALTER TABLE ' + table + ' DROP CONSTRAINT simulate_failure');

  const applied = sync('--apply');
  assert.equal(applied.appliedFields, 276);
  assert.deepEqual(applied.changes, preview.changes);
  assert.deepEqual(await db.product.findUnique({ where: where(warranties[0]) }),
    { ...product, warrantyStatus: warranties[0].warrantyStatus });
  assert.equal((await db.product.findUnique({ where: where(warranties[1]) })).warrantyStatus, manual);
  assert.equal(await db.product.count(), 139);
  assert.deepEqual(await db.order.findUnique({ where: { id: order.id }, include: { items: true } }), order);
  const repeated = sync('--apply');
  assert.equal(repeated.currentFields, 276);
  assert.equal(repeated.appliedFields, 0);
  assert.deepEqual(repeated.conflicts, preview.conflicts);
  assert.deepEqual(repeated.missingSerials, preview.missingSerials);

  const server = createTestApp(db).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  for (const [row, field] of [[warranties[0], 'warrantyStatus'], [distributors[0], 'distributorInformation'], [rows[0], 'warrantyStatus'], [rows[0], 'distributorInformation']]) {
    const { id } = await db.product.findUniqueOrThrow({ where: where(row) });
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/products/' + id);
    assert.equal(response.status, 200);
    const body = await response.json();
    if (row[field] === null) assert.ok(body[field].startsWith('DEMO - '));
    else assert.equal(body[field], row[field]);
  }
});
