import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('SCRUM-109 product photos match on listing and detail, including on mobile and after load errors', async t => {
  const { lamp, last } = await seedDemo(db);
  const { origin, browser } = await startDemo(t, db);
  const catalog = [[lamp, 'demo-lamp'], [last, 'last-unit']];
  for (const [name, model, slug, stock] of [
    ['Velvet Matte Lipstick', 'VM-12 Rosewood', 'velvet-matte-lipstick', 24],
    ['Hydrating Face Serum', 'HS-30 30 ml', 'hydrating-face-serum', 4],
    ['Rose Eau de Parfum', 'RP-50 50 ml', 'rose-eau-de-parfum', 0],
    ['Unpictured product', 'unknown', null, 3],
  ]) {
    const product = await db.product.create({ data: { name, model, serialNumber: model,
      description: name, price: '15.00', stockQuantity: stock, categoryId: lamp.categoryId,
      warrantyStatus: 'Current', distributorInformation: 'Sulina' } });
    catalog.push([product, slug]);
  }

  const page = await browser.newPage({ baseURL: origin });
  page.setDefaultTimeout(6000);
  // Product image assertions use local assets, not remote font stylesheets.
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route('https://fonts.gstatic.com/**', route => route.abort());
  async function checkImage(scope, name, slug) {
    if (!slug) {
      await scope.getByRole('img', { name: name + ': image unavailable', exact: true }).waitFor();
      return null;
    }
    const image = scope.getByRole('img', { name, exact: true });
    await image.scrollIntoViewIfNeeded();
    const source = await image.evaluate(async img => {
      await img.decode();
      return img.naturalWidth > 0 && img.currentSrc;
    });
    assert.ok(source && new URL(source).pathname.includes('/' + slug + '-'), name);
    return source;
  }

  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [product, slug] of catalog) {
      await page.goto('/products');
      const tile = page.getByRole('article').filter({ has: page.getByRole('heading', { name: product.name, exact: true }) });
      const listingSrc = await checkImage(tile, product.name, slug);
      await tile.getByRole('link', { name: product.name, exact: true }).click();
      await page.getByRole('heading', { name: product.name, exact: true, level: 1 }).waitFor();
      assert.equal(await checkImage(page, product.name, slug), listingSrc);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }

  await page.route('**/assets/demo-lamp-*.webp', route => route.fulfill({ status: 404, body: '' }));
  await page.route('**/assets/rose-eau-de-parfum-*.webp', route => route.fulfill({ status: 404, body: '' }));
  await page.goto('/products');
  const tileFor = name => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const perfume = tileFor('Rose Eau de Parfum');
  await perfume.scrollIntoViewIfNeeded();
  await checkImage(perfume, 'Rose Eau de Parfum', null);
  assert.ok(await perfume.getByRole('button', { name: 'Sold out' }).isDisabled());
  const lampTile = tileFor(lamp.name);
  await lampTile.scrollIntoViewIfNeeded();
  await checkImage(lampTile, lamp.name, null);
  await lampTile.getByRole('link', { name: lamp.name }).click();
  await page.getByRole('heading', { name: lamp.name, exact: true, level: 1 }).waitFor();
  await checkImage(page, lamp.name, null);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.getByRole('link', { name: 'Cart with 1 items' }).waitFor();
});
