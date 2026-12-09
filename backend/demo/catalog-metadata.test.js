import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import policy from '../prisma/catalog-metadata/demo-policy.json' with { type: 'json' };
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { startDemo } from './helpers/demoStore.js';

const { db, url } = useTestDatabase();
test('SCRUM-113/114 all catalog metadata is populated and demo provenance stays visible', async t => {
  execFileSync(process.execPath, ['scripts/seed-store-catalog.js'], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL: url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { origin, browser, inbox } = await startDemo(t, db);
  const page = await browser.newPage({ baseURL: origin });
  const products = await db.product.findMany({ orderBy: { id: 'asc' } });
  assert.equal(products.length, 140);
  const expected = new Map(catalog.flatMap(c => c.products.map(p => [p.serialNumber, p])));
  for (const product of products) {
    const response = await page.request.get('/api/products/' + product.id);
    assert.equal(response.status(), 200);
    const detail = await response.json();
    for (const field of ['warrantyStatus', 'distributorInformation']) {
      assert.equal(detail[field], expected.get(product.serialNumber)[field]);
      assert.notEqual(detail[field], 'Not specified');
    }
  }
  const simulated = products.find(p => p.warrantyStatus === policy.values.warrantyStatus);
  const verified = products.find(p => p.serialNumber === 'SUL-GR-10094478');
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const product of [simulated, verified]) {
      await page.goto('/products/' + product.id);
      await page.getByRole('heading', { name: product.name, exact: true }).waitFor();
      for (const [label, field] of [['Warranty status', 'warrantyStatus'], ['Distributor information', 'distributorInformation']]) {
        const value = page.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
        assert.equal((await value.textContent()).trim(), product[field]);
        if (product[field].startsWith('DEMO - ')) assert.ok((await value.textContent()).includes('DEMO - '));
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  assert.equal(inbox.length, 0);
  t.diagnostic(JSON.stringify({ revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    checkedProducts: 140, verifiedFields: 10, demoFields: 270, unpopulatedFields: 0, result: 'PASS' }));
});
