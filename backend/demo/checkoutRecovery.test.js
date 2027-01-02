import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('a late paid receipt cannot erase a new account cart and corrupted cache does not crash checkout', async t => {
  const { buyer, rival, lamp, last } = await seedDemo(db);
  const { origin, browser } = await startDemo(t, db);
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function login(user, navigate = false) {
    if (navigate) await page.goto(origin + '/login');
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  }
  async function add(product) {
    await page.getByRole('link', { name: 'Products', exact: true }).click();
    await page.locator('.product-card').filter({ hasText: product.name })
      .getByRole('button', { name: 'Add to cart', exact: true }).click();
    await page.getByRole('link', { name: 'Cart with 1 items', exact: true }).click();
    await page.getByRole('link', { name: 'Proceed to checkout', exact: true }).click();
    await page.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
  }
  await login(buyer, true);
  await add(lamp);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let reached;
  const committed = new Promise(resolve => { reached = resolve; });
  t.after(() => release());
  // Delay only delivery of a real already-committed API response, not the order.
  await page.route('**/api/checkout', async route => {
    const response = await route.fetch();
    reached({ status: response.status(), body: await response.json() });
    await held;
    await route.fulfill({ response });
  });
  try {
    // Follow SPA links throughout: a full navigation would discard the very
    // JavaScript context whose late response this regression must exercise.
    // Use the listed synthetic fixture already rendered by the application.
    const card = await page.locator('.checkout-hint strong').first().innerText();
    await page.getByLabel('Test card number').fill(card);
    await page.getByRole('button', { name: 'Pay now', exact: true }).click();
    const receipt = await committed;
    assert.equal(receipt.status, 201);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('link', { name: 'Login', exact: true }).waitFor();
    await login(rival);
    await add(last);
    const received = page.waitForResponse(response => response.url() === origin + '/api/checkout');
    release();
    await (await received).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(new URL(page.url()).pathname, '/checkout');
    assert.equal(await page.locator('.checkout-items').getByText(last.name, { exact: true }).count(), 1);
    const saved = await page.evaluate(id => JSON.parse(localStorage.getItem('sulina.accountCart.' + id)), rival.id);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].product.id, last.id);
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
    assert.equal(await db.order.count({ where: { customerId: rival.id } }), 0);

    await page.evaluate(({ id, valid }) => localStorage.setItem('sulina.accountCart.' + id,
      JSON.stringify([{ product: { id: 999999, name: 'Corrupted cached item', price: {} }, quantity: 1 }, ...valid])),
    { id: rival.id, valid: saved });
    await page.reload();
    await page.getByRole('button', { name: 'Pay now', exact: true }).waitFor();
    assert.equal(await page.locator('.checkout-items li').count(), 1);
    assert.equal(await page.locator('.checkout-items').getByText(last.name, { exact: true }).count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    release();
  }
});
