import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase();
function run(script, ...args) {
  return execFileSync(process.execPath, ['scripts/' + script, ...args], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const sync = (...args) => JSON.parse(run('sync-catalog-descriptions.js', ...args));

test('description sync updates existing products only, validates all matches and is repeatable', async () => {
  run('seed-store-catalog.js');
  assert.equal(sync().current, 140);
  await db.product.updateMany({ data: { description: 'Previous description' } });
  const products = catalog.flatMap(category => category.products);
  await db.product.update({ where: { serialNumber: products[0].serialNumber },
    data: { price: '317.43', stockQuantity: 4, salesCount: 12 } });
  const before = await db.product.findMany({ orderBy: { serialNumber: 'asc' } });
  assert.equal(sync('--dry-run').pending, 140);
  assert.deepEqual(await db.product.findMany({ orderBy: { serialNumber: 'asc' } }), before);
  const last = products.at(-1);
  await db.product.update({ where: { serialNumber: last.serialNumber }, data: { name: 'Different name' } });
  assert.throws(() => sync('--apply'), /Missing or mismatched catalog product/);
  assert.equal(await db.product.count({ where: { description: 'Previous description' } }), 140);
  await db.product.update({ where: { serialNumber: last.serialNumber }, data: { name: last.name } });
  const validatedBefore = await db.product.findMany({ orderBy: { serialNumber: 'asc' } });
  assert.equal(sync('--apply').updated, 140);
  const after = await db.product.findMany({ orderBy: { serialNumber: 'asc' } });
  const desired = new Map(products.map(product => [product.serialNumber, product.description]));
  for (const product of after) assert.equal(product.description, desired.get(product.serialNumber));
  const withoutDescription = rows => rows.map(({ description, ...product }) => product);
  assert.deepEqual(withoutDescription(after), withoutDescription(validatedBefore));
  assert.equal(sync('--apply').updated, 0);
  assert.equal(sync().current, 140);
});
