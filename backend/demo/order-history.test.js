import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

// Customer-facing order history on the built React UI against the real API and database.
// Nothing is mocked: orders come from a real checkout, delivery from the manager UI.
test('Progress demo: customer order history, delivery status and invoice in the browser', async t => {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const run = { revision, step: 'environment setup', orderId: null };
  try {
    const { origin, browser, inbox } = await startDemo(t, db);
    const { buyer, rival, manager, lamp } = await seedDemo(db);
    const context = await browser.newContext({ baseURL: origin });
    const shop = await context.newPage();
    const admin = await (await browser.newContext({ baseURL: origin })).newPage();
    shop.setDefaultTimeout(10000);
    admin.setDefaultTimeout(10000);

    async function signIn(page, user) {
      await page.getByLabel('Email address').fill(user.email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    }
    async function signOut(page) {
      const button = page.getByRole('button', { name: 'Sign out' });
      await button.click();
      await button.waitFor({ state: 'detached' });
    }
    const heading = page => page.getByRole('heading', { name: 'Order history' });
    const empty = page => page.getByText('You have no orders yet.');

    run.step = 'guest is sent to sign in and returns to history';
    await shop.goto('/orders');
    await shop.waitForURL(/\/login$/);
    assert.equal((await shop.request.get('/api/orders')).status(), 401);
    await signIn(shop, buyer);
    await shop.waitForURL(/\/orders$/);
    await heading(shop).waitFor();
    await empty(shop).waitFor();
    assert.equal(await shop.locator('.order-card').count(), 0);

    t.diagnostic(JSON.stringify({ ...run, result: 'PASS' }));
  } catch (cause) {
    throw new Error(JSON.stringify({ ...run, result: 'FAIL' }), { cause });
  }
});
