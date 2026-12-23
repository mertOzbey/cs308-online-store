import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('SCRUM-108 customers manage their own favorites across catalog, detail and sessions', async t => {
  const { origin, browser } = await startDemo(t, db);
  const { buyer, rival, lamp } = await seedDemo(db);
  const page = await browser.newPage({ baseURL: origin });
  page.setDefaultTimeout(8000);
  // Functional assertions do not depend on third-party web fonts. Keep the
  // isolated demo from timing out while a remote stylesheet is unavailable.
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route('https://fonts.gstatic.com/**', route => route.abort());

  async function signIn(user) {
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  const add = page.getByRole('button', { name: 'Add to favorites — ' + lamp.name });
  const remove = page.getByRole('button', { name: 'Remove from favorites — ' + lamp.name });
  const empty = page.getByText('You haven’t saved any favorites yet.');

  await page.goto('/products?q=Lamp');
  await page.getByRole('link', { name: 'Sign in to save favorites' }).click();
  await signIn(buyer);
  await add.click();
  await remove.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('q'), 'Lamp');

  await page.getByRole('link', { name: lamp.name }).click();
  await remove.click();
  await add.click();
  await remove.waitFor();

  await db.product.update({ where: { id: lamp.id }, data: { price: '34.50', stockQuantity: 0 } });
  await page.getByRole('link', { name: 'Favorites', exact: true }).click();
  await page.getByText('₺34,50').waitFor();
  await page.getByText('Out of stock').waitFor();
  assert.ok(await page.getByRole('button', { name: 'Sold out' }).isDisabled());

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(rival);
  await empty.waitFor();
  assert.equal(await remove.count(), 0);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(buyer);
  await remove.waitFor();
  await page.reload();
  await remove.click();
  await empty.waitFor();
  await page.reload();
  await empty.waitFor();
});
