import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import policy from '../prisma/catalog-metadata/demo-policy.json' with { type: 'json' };
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { startDemo } from './helpers/demoStore.js';

const { db, url } = useTestDatabase();

// FINAL-06 (Course Project 2, 9): every seeded product shows all nine required fields through the public API,
// and every simulated warranty or distributor value is the approved, visibly labelled DEMO text.
test('FINAL-06 all 140 catalog products expose ID, name, model, serial, description, stock, price, warranty and distributor', async t => {
  execFileSync(process.execPath, ['scripts/seed-store-catalog.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { origin, browser } = await startDemo(t, db);
  const page = await browser.newPage({ baseURL: origin });
  const expected = new Map(catalog.flatMap(c => c.products.map(p => [p.serialNumber, { ...p, category: c.name }])));
  assert.equal(expected.size, 140);
  const ids = (await db.product.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(p => p.id);
  assert.equal(ids.length, 140);
  const seen = new Set();
  const demo = { warrantyStatus: 0, distributorInformation: 0 };
  for (const id of ids) {
    const response = await page.request.get('/api/products/' + id);
    assert.equal(response.status(), 200);
    const product = await response.json();
    const source = expected.get(product.serialNumber);
    assert.ok(source, 'Unknown serial number ' + product.serialNumber);
    assert.equal(product.id, id);
    assert.ok(!seen.has(product.serialNumber), 'Duplicate serial number ' + product.serialNumber);
    seen.add(product.serialNumber);
    for (const field of ['name', 'model', 'serialNumber', 'description', 'warrantyStatus', 'distributorInformation']) {
      assert.equal(typeof product[field], 'string', `${id} ${field}`);
      assert.ok(product[field].trim().length > 0, `${id} ${field} is empty`);
      assert.notEqual(product[field], 'Not specified', `${id} ${field}`);
      assert.equal(product[field], source[field], `${id} ${field}`);
    }
    assert.ok(Number.isInteger(product.stockQuantity) && product.stockQuantity >= 0, `${id} stock`);
    assert.equal(product.stockQuantity, source.stockQuantity, `${id} stock`);
    assert.ok(Number(product.price) > 0, `${id} price`);
    assert.equal(Number(product.price), Number(source.price), `${id} price`);
    for (const field of Object.keys(demo)) {
      if (product[field].startsWith('DEMO')) {
        assert.equal(product[field], policy.values[field], `${id} ${field} must be the approved DEMO text`);
        demo[field] += 1;
      }
    }
  }
  assert.equal(seen.size, 140);
  t.diagnostic(JSON.stringify({ products: seen.size, demoWarranty: demo.warrantyStatus, demoDistributor: demo.distributorInformation }));
});
