import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase();
const seed = () => execFileSync(process.execPath, ['scripts/seed-store-catalog.js'], {
  cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL: url },
});

test('loads every catalog record and preserves store changes on repeat runs', async () => {
  seed();
  assert.equal(await db.category.count(), 14);
  assert.equal(await db.product.count(), 140);
  for (const category of catalog) {
    assert.equal(category.products.length, 10);
    const products = await db.product.findMany({
      where: { category: { name: category.name } },
      select: Object.fromEntries(Object.keys(category.products[0]).map(key => [key, true])),
    });
    const bySerial = new Map(products.map(product => [product.serialNumber, product]));
    for (const item of category.products) {
      const product = bySerial.get(item.serialNumber);
      assert.deepEqual({ ...product, price: product.price.toString() }, item);
    }
  }
  const where = { serialNumber: catalog[0].products[0].serialNumber };
  await db.product.update({ where, data: { stockQuantity: 0, salesCount: 17 } });
  seed();
  assert.equal(await db.category.count(), 14);
  assert.equal(await db.product.count(), 140);
  assert.deepEqual(await db.product.findUniqueOrThrow({
    where, select: { stockQuantity: true, salesCount: true },
  }), { stockQuantity: 0, salesCount: 17 });
});
