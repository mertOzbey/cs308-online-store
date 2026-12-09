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

    run.step = 'customer pays for two lamps';
    await shop.goto('/products/' + lamp.id);
    await shop.getByRole('button', { name: 'Add to cart' }).click();
    await shop.getByRole('link', { name: 'Cart with 1 items' }).click();
    await shop.getByLabel('Quantity for ' + lamp.name).fill('2');
    await shop.getByRole('button', { name: 'Update quantity' }).click();
    await shop.getByRole('link', { name: 'Cart with 2 items' }).waitFor();
    await shop.goto('/checkout');
    await shop.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
    const card = shop.getByLabel('Test card number');
    await card.fill('4242 4242 4242 4242');
    const [response] = await Promise.all([
      shop.waitForResponse(r => r.url() === origin + '/api/checkout'),
      card.press('Enter'),
    ]);
    assert.equal(response.status(), 201);
    const { order } = await response.json();
    run.orderId = order.orderId;
    await shop.getByRole('heading', { name: order.invoiceNumber }).waitFor();

    const stored = await db.order.findUniqueOrThrow({ where: { id: order.orderId }, include: { items: true } });
    assert.equal(stored.customerId, buyer.id);
    assert.equal(stored.total.toFixed(2), '25.00');
    assert.deepEqual(stored.items.map(i => [i.productId, i.quantity]), [[lamp.id, 2]]);

    run.step = 'history lists the processing order';
    await shop.getByRole('link', { name: 'Orders', exact: true }).click();
    await heading(shop).waitFor();
    const entry = shop.getByTestId('order-' + order.orderId);
    async function expectStatus(label, status) {
      const badge = entry.locator('.order-card__status');
      await badge.getByText(label, { exact: true }).waitFor();
      assert.equal(await badge.getAttribute('data-status'), status);
    }
    await entry.getByRole('heading', { name: 'Order #' + order.orderId }).waitFor();
    const purchased = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/Istanbul' })
      .format(stored.purchasedAt);
    await entry.getByText('Purchased ' + purchased).waitFor();
    await entry.getByText('Invoice ' + order.invoiceNumber).waitFor();
    await entry.getByText(lamp.name + ' × 2', { exact: true }).waitFor();
    const total = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format('25.00');
    assert.equal((await entry.locator('.order-card__total span').nth(1).textContent()).trim(), total);
    await expectStatus('Processing', 'processing');
    assert.equal(await shop.locator('.order-card').count(), 1);

    run.step = 'invoice link opens the matching PDF';
    await entry.getByRole('link', { name: 'View invoice' }).click();
    await shop.waitForURL(new RegExp('/orders/' + order.orderId + '/invoice$'));
    await shop.getByRole('heading', { name: order.invoiceNumber }).waitFor();
    const pdfPath = '/api/invoices/' + encodeURIComponent(order.invoiceNumber) + '/pdf';
    const [popup, pdfResponse] = await Promise.all([
      shop.waitForEvent('popup'),
      context.waitForEvent('response', { predicate: r => r.url() === origin + pdfPath }),
      shop.getByRole('link', { name: 'View PDF invoice' }).click(),
    ]);
    assert.equal(pdfResponse.status(), 200);
    assert.match(pdfResponse.headers()['content-type'], /^application\/pdf/);
    // Chromium's native PDF viewer may expose its HTML wrapper as the navigation
    // response body. Fetch the same invoice with the customer's session to parse
    // the actual PDF bytes, while retaining the browser link checks above.
    const pdfDownload = await context.request.get(pdfPath);
    assert.equal(pdfDownload.status(), 200);
    assert.match(pdfDownload.headers()['content-type'], /^application\/pdf/);
    const pdfBytes = await pdfDownload.body();
    assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');
    const reader = getDocument({ data: new Uint8Array(pdfBytes) });
    try {
      const pdf = await reader.promise;
      const text = (await (await pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' ');
      for (const value of [order.invoiceNumber, lamp.name, order.total + ' TRY']) {
        assert.ok(text.includes(value), 'Missing invoice PDF value: ' + value);
      }
    } finally {
      await reader.destroy();
    }
    await popup.close();

    run.step = 'manager advances delivery, customer sees each status';
    await admin.goto('/admin/deliveries');
    await signIn(admin, manager);
    const delivery = admin.getByTestId('delivery-' + order.orderId);
    await delivery.getByRole('button', { name: 'Mark in transit' }).click();
    await delivery.getByText('In transit', { exact: true }).waitFor();
    await shop.goto('/orders');
    await expectStatus('In transit', 'in-transit');
    await delivery.getByRole('button', { name: 'Mark delivered' }).click();
    await delivery.getByText('Delivered', { exact: true }).waitFor();
    await shop.reload();
    await expectStatus('Delivered', 'delivered');

    run.step = 'history card fits a mobile viewport';
    await shop.setViewportSize({ width: 360, height: 800 });
    await shop.reload();
    await expectStatus('Delivered', 'delivered');
    const overflow = await shop.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const cards = [...document.querySelectorAll('.order-card, .order-card *')];
      return {
        page: document.documentElement.scrollWidth - width,
        clipped: cards.filter(el => el.getBoundingClientRect().right > width + 0.5)
          .map(el => el.className || el.tagName),
      };
    });
    assert.ok(overflow.page <= 0, 'Order history scrolls sideways on mobile: ' + overflow.page + 'px');
    assert.deepEqual(overflow.clipped, []);
    await shop.setViewportSize({ width: 1280, height: 800 });

    run.step = 'account switch shows only the second customer';
    await signOut(shop);
    await shop.goto('/orders');
    await shop.waitForURL(/\/login$/);
    await signIn(shop, rival);
    await shop.waitForURL(/\/orders$/);
    await empty(shop).waitFor();
    assert.equal(await shop.getByTestId('order-' + order.orderId).count(), 0);
    assert.deepEqual(await (await shop.request.get('/api/orders')).json(), []);

    run.step = 'second customer cannot open the first invoice directly';
    await shop.goto('/orders/' + order.orderId + '/invoice');
    await shop.getByRole('heading', { name: 'Invoice unavailable' }).waitFor();
    assert.equal(await shop.getByText(order.invoiceNumber).count(), 0);
    for (const path of ['/api/orders/' + order.orderId, '/api/invoices/' + encodeURIComponent(order.invoiceNumber), pdfPath]) {
      assert.equal((await shop.request.get(path)).status(), 404, path);
    }

    run.step = 'isolated mailbox';
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to.value[0].address, buyer.email);
    assert.ok(inbox.every(mail => mail.to.value.every(to => to.address.endsWith('@example.test'))));
    t.diagnostic(JSON.stringify({ ...run, result: 'PASS' }));
  } catch (cause) {
    throw new Error(JSON.stringify({ ...run, result: 'FAIL' }), { cause });
  }
});
