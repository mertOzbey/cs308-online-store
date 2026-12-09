import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { startDemo, seedDemo, password } from './helpers/demoStore.js';

const { db } = useTestDatabase();

async function signIn(page, email) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function verifyPdf(attachment, invoice, productName) {
  assert.equal(attachment.contentType, 'application/pdf');
  assert.equal(attachment.filename, invoice.invoiceNumber + '.pdf');
  const reader = getDocument({ data: new Uint8Array(attachment.content) });
  try {
    const pdf = await reader.promise;
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map(item => item.str).join(' ');
    for (const value of [invoice.invoiceNumber, productName, invoice.total + ' TRY']) {
      assert.ok(text.includes(value), 'Missing invoice PDF value: ' + value);
    }
  } finally {
    await reader.destroy();
  }
}

test('SCRUM-105 merged store, isolated mailbox and last-unit race', async t => {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const run = { revision, step: 'environment setup', orderId: null, raceOrderId: null };
  try {
    const { origin, browser, inbox } = await startDemo(t, db);
    const { buyer, rival, manager, lamp, last } = await seedDemo(db);
    const shop = await browser.newPage({ baseURL: origin });
    const admin = await browser.newPage({ baseURL: origin });
    shop.setDefaultTimeout(10000);
    admin.setDefaultTimeout(10000);
    run.step = 'category, name/description search, price/popularity sorting and out-of-stock product';
    const soldOut = await db.product.create({ data: {
      name: 'Demo Sold Out', model: 'OUT-117', serialNumber: 'OUT-117',
      description: 'Searchable unavailable sample', stockQuantity: 0, price: '20.00',
      salesCount: 9, categoryId: lamp.categoryId,
      warrantyStatus: 'Demo only', distributorInformation: 'Fictional demo distributor',
    } });
    const other = await db.category.create({ data: { name: 'Other rehearsal category' } });
    await db.product.create({ data: {
      name: 'Outside category', model: 'OTHER-117', serialNumber: 'OTHER-117',
      description: 'Excluded by category filter', stockQuantity: 1, price: '1.00',
      categoryId: other.id, warrantyStatus: 'Demo only', distributorInformation: 'Demo only',
    } });
    await shop.goto('/products');
    await shop.getByLabel('Category', { exact: true }).selectOption(String(lamp.categoryId));
    const names = () => shop.locator('.product-card__name').allTextContents();
    await shop.waitForFunction(() => document.querySelectorAll('.product-card').length === 3 &&
      document.querySelector('.product-grid')?.getAttribute('aria-busy') === 'false');
    assert.deepEqual((await names()).sort(), [lamp.name, last.name, soldOut.name].sort());
    for (const [sort, expected] of [
      ['price_desc', [soldOut.name, lamp.name, last.name]],
      ['price_asc', [lamp.name, last.name, soldOut.name]],
      ['popularity', [soldOut.name, lamp.name, last.name]],
    ]) {
      await Promise.all([
        shop.waitForResponse(r => r.url().includes('/api/products?') && new URL(r.url()).searchParams.get('sort') === sort),
        shop.getByLabel('Sort by').selectOption(sort),
      ]);
      await shop.waitForFunction(() => document.querySelector('.product-grid')?.getAttribute('aria-busy') === 'false');
      assert.deepEqual(await names(), expected);
    }
    for (const query of [soldOut.name, 'unavailable sample']) {
      await shop.getByLabel('Search products', { exact: true }).fill(query);
      await shop.waitForFunction(() => document.querySelectorAll('.product-card').length === 1 &&
        document.querySelector('.product-grid')?.getAttribute('aria-busy') === 'false');
      assert.deepEqual(await names(), [soldOut.name]);
      assert.ok(await shop.getByRole('button', { name: 'Sold out', exact: true }).isDisabled());
    }
    await shop.getByRole('link', { name: soldOut.name, exact: true }).click();
    assert.ok(await shop.getByRole('button', { name: 'Sold out', exact: true }).isDisabled());

    run.step = 'all nine product fields on the detail screen';
    await shop.goto('/products/' + lamp.id);
    await shop.getByRole('heading', { name: lamp.name, exact: true }).waitFor();
    for (const [label, value] of [
      ['Product ID', lamp.id], ['Model', lamp.model], ['Serial number', lamp.serialNumber],
      ['Stock quantity', 5], ['Warranty status', lamp.warrantyStatus],
      ['Distributor information', lamp.distributorInformation],
    ]) {
      assert.equal((await shop.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]').textContent()).trim(), String(value));
    }
    await shop.getByText(lamp.description, { exact: true }).waitFor();
    assert.ok((await shop.locator('.detail-price').textContent()).includes('12,50'));

    run.step = 'guest cart and login';
    await shop.goto('/products/' + lamp.id);
    await shop.getByRole('button', { name: 'Add to cart' }).click();
    await shop.getByRole('link', { name: 'Cart with 1 items' }).click();
    await shop.getByLabel('Quantity for ' + lamp.name).fill('2');
    await shop.getByRole('button', { name: 'Update quantity' }).click();
    await shop.getByRole('link', { name: 'Cart with 2 items' }).waitFor();
    await shop.reload();
    await shop.getByRole('heading', { name: lamp.name }).waitFor();
    await shop.getByRole('link', { name: 'Sign in to checkout' }).click();
    await signIn(shop, buyer.email);
    await shop.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
    await shop.getByText(lamp.name, { exact: true }).waitFor();

    async function pay(number, expectedToken) {
      const field = shop.getByLabel('Test card number');
      await field.fill(number);
      const [response] = await Promise.all([
        shop.waitForResponse(r => r.url() === origin + '/api/checkout'),
        field.press('Enter'),
      ]);
      const payload = response.request().postDataJSON();
      assert.deepEqual(Object.keys(payload).sort(), ['idempotencyKey', 'items', 'paymentToken']);
      assert.equal(payload.paymentToken, expectedToken);
      const stored = await shop.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      assert.ok(!stored.replace(/[ -]/g, '').includes(number.replaceAll(' ', '')));
      return { status: response.status(), body: await response.json() };
    }
    run.step = 'declined payment';
    const decline = await pay('4000 0000 0000 0002', 'mock_decline');
    assert.equal(decline.status, 402);
    assert.equal(decline.body.code, 'PAYMENT_DECLINED');
    assert.equal(await db.order.count(), 0);
    assert.equal(inbox.length, 0);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: lamp.id } })).stockQuantity, 5);
    await shop.getByRole('link', { name: 'Cart with 2 items' }).waitFor();

    run.step = 'approved payment and invoice';
    const approved = await pay('4242 4242 4242 4242', 'mock_approve');
    run.orderId = approved.body.order?.orderId ?? null;
    assert.equal(approved.status, 201);
    const order = approved.body.order;
    assert.equal(order.customerId, buyer.id);
    assert.equal(order.items[0].productId, lamp.id);
    assert.equal(order.items[0].quantity, 2);
    assert.equal(order.total, '25.00');
    await shop.getByRole('heading', { name: order.invoiceNumber }).waitFor();
    await shop.getByRole('link', { name: 'Cart with 0 items' }).waitFor();
    const storedProduct = await db.product.findUniqueOrThrow({ where: { id: lamp.id } });
    assert.equal(storedProduct.stockQuantity, 3);
    assert.equal(storedProduct.salesCount, 2);
    run.step = 'open the invoice PDF from the invoice screen';
    const pdfPath = '/api/invoices/' + encodeURIComponent(order.invoiceNumber) + '/pdf';
    const [pdfPage, pdfResponse] = await Promise.all([
      shop.waitForEvent('popup'),
      shop.context().waitForEvent('response', {
        predicate: r => r.url() === origin + pdfPath, timeout: 10000,
      }),
      shop.getByRole('link', { name: 'View PDF invoice' }).click(),
    ]);
    assert.equal(pdfResponse.status(), 200);
    assert.match(pdfResponse.headers()['content-type'], /^application\/pdf/);
    await pdfPage.close();
    run.step = 'SMTP mailbox and attached PDF';
    assert.equal(inbox.length, 1);
    const [mail] = inbox;
    assert.equal(mail.to.value[0].address, buyer.email);
    assert.equal(mail.attachments.length, 1);
    await verifyPdf(mail.attachments[0], order, lamp.name);

    run.step = 'history from separate sessions';
    const historySession = await browser.newContext({ baseURL: origin });
    const second = await browser.newContext({ baseURL: origin });
    for (const [session, user] of [[historySession, buyer], [second, rival]]) {
      const login = await session.request.post('/api/auth/login', { headers: { Origin: origin },
        data: { email: user.email, password } });
      assert.equal(login.status(), 200);
    }
    const rivalHistory = await second.request.get('/api/orders');
    assert.equal(rivalHistory.status(), 200);
    assert.deepEqual(await rivalHistory.json(), []);
    assert.equal((await second.request.get(pdfPath)).status(), 404);
    async function checkHistory(status) {
      const response = await historySession.request.get('/api/orders');
      assert.equal(response.status(), 200);
      const history = await response.json();
      assert.equal(history.length, 1);
      assert.equal(history[0].orderId, run.orderId);
      assert.equal(history[0].status, status);
      await shop.goto('/orders');
      const card = shop.getByTestId('order-' + run.orderId);
      const label = { processing: 'Processing', 'in-transit': 'In transit', delivered: 'Delivered' }[status];
      await card.getByText(label, { exact: true }).waitFor();
      await card.getByText(lamp.name + ' × 2', { exact: true }).waitFor();
      await card.getByRole('link', { name: 'View invoice' }).waitFor();
    }
    run.step = 'delivery and review eligibility';
    await checkHistory('processing');
    await shop.goto('/products/' + lamp.id);
    await shop.getByText('You can review only products delivered to you.').waitFor();
    await admin.goto('/admin/deliveries');
    await signIn(admin, manager.email);
    const delivery = admin.getByTestId('delivery-' + run.orderId);
    await delivery.getByRole('button', { name: 'Mark in transit' }).click();
    await delivery.getByText('In transit', { exact: true }).waitFor();
    await checkHistory('in-transit');
    await delivery.getByRole('button', { name: 'Mark delivered' }).click();
    await delivery.getByText('Delivered', { exact: true }).waitFor();
    await checkHistory('delivered');
    await shop.goto('/products/' + lamp.id);

    run.step = 'immediate rating and moderated publication';
    const comment = 'Verified purchase for demo order ' + run.orderId;
    await shop.reload();
    await shop.getByRole('button', { name: 'Rate 4 stars' }).click();
    await shop.getByLabel('Your comment').fill(comment);
    await shop.getByRole('button', { name: 'Submit review' }).click();
    await shop.getByText('Your comment is awaiting moderation.').waitFor();
    await shop.getByText('4.00 / 5').waitFor();
    const publicComments = '/api/products/' + lamp.id + '/comments';
    const pending = await shop.request.get(publicComments);
    assert.equal(pending.status(), 200);
    assert.deepEqual(await pending.json(), []);
    const observer = await second.newPage();
    await observer.goto('/products/' + lamp.id);
    await observer.getByText('No approved comments yet.').waitFor();
    await admin.goto('/admin/moderation');
    const entry = admin.getByRole('listitem').filter({ hasText: comment });
    await entry.getByRole('button', { name: 'Approve' }).click();
    await admin.getByText('Comment approved successfully.').waitFor();
    await observer.reload();
    await observer.getByText(comment, { exact: true }).waitFor();
    await shop.reload();
    await shop.getByText(comment, { exact: true }).waitFor();
    await shop.getByText('4.00 / 5').waitFor();

    run.step = 'concurrent last-unit checkouts';
    const results = await Promise.all([shop.request, second.request].map(async request => {
      const response = await request.post('/api/checkout', { headers: { Origin: origin }, data: {
        idempotencyKey: randomUUID(), paymentToken: 'mock_approve', items: [{ productId: last.id, quantity: 1 }],
      } });
      return { status: response.status(), body: await response.json() };
    }));
    const winner = results.find(r => r.status === 201);
    run.raceOrderId = winner?.body.order?.orderId ?? null;
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(results.find(r => r.status === 409).body.code, 'STOCK_CONFLICT');
    assert.equal(await db.order.count({ where: { items: { some: { productId: last.id } } } }), 1);
    const remaining = await db.product.findUniqueOrThrow({ where: { id: last.id } });
    assert.equal(remaining.stockQuantity, 0);
    assert.equal(remaining.salesCount, 1);
    assert.equal(inbox.length, 2);
    t.diagnostic(JSON.stringify({ ...run, result: 'PASS' }));
  } catch (cause) {
    throw new Error(JSON.stringify({ ...run, result: 'FAIL' }), { cause });
  }
});
