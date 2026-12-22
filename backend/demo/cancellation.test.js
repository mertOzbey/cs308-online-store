import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('customer cancels a checkout, keeps the original PDF and sees the same result after replay', async t => {
  const { origin, browser, inbox } = await startDemo(t, db);
  const { buyer, rival, manager, lamp, last } = await seedDemo(db);
  async function signIn(page, account, path) {
    await page.goto(path);
    await page.waitForURL(/\/login(?:\?|$)/);
    await page.getByLabel('Email address').fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => url.pathname === path);
  }

  const shop = await browser.newPage({ baseURL: origin });
  const admin = await browser.newPage({ baseURL: origin });
  const other = await browser.newPage({ baseURL: origin });

  await signIn(shop, buyer, '/orders');
  await shop.goto('/products/' + lamp.id);
  await shop.getByRole('button', { name: 'Add to cart' }).click();
  await shop.getByRole('link', { name: 'Cart with 1 items' }).waitFor();
  await shop.goto('/checkout');
  const card = shop.getByLabel('Test card number');
  await card.fill('4242 4242 4242 4242');
  const [payment] = await Promise.all([
    shop.waitForResponse(response => response.url() === origin + '/api/checkout'),
    card.press('Enter'),
  ]);
  assert.equal(payment.status(), 201);
  const checkout = payment.request().postDataJSON();
  const original = await payment.json();
  const { orderId, invoiceNumber, total } = original.order;
  const invoicePath = '/api/invoices/' + encodeURIComponent(invoiceNumber);
  const invoice = await (await shop.request.get(invoicePath)).json();
  const cancelPath = `/api/orders/${orderId}/cancel`;
  const cancel = page => page.request.post(cancelPath, { headers: { Origin: origin }, data: {} });
  const count = () => db.product.findUniqueOrThrow({ where: { id: lamp.id },
    select: { stockQuantity: true, salesCount: true } });
  assert.deepEqual(await count(), { stockQuantity: 4, salesCount: 1 });

  await shop.goto('/orders');
  const entry = shop.getByTestId('order-' + orderId);
  await entry.getByText('Processing', { exact: true }).waitFor();
  await entry.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = shop.getByRole('dialog', { name: `Cancel order #${orderId}?` });
  await dialog.getByRole('button', { name: 'Keep order' }).click();
  assert.deepEqual(await count(), { stockQuantity: 4, salesCount: 1 });
  await entry.getByRole('button', { name: 'Cancel order' }).click();
  const [cancelled] = await Promise.all([
    shop.waitForResponse(response => response.url() === origin + cancelPath),
    dialog.getByRole('button', { name: 'Confirm cancellation' }).click(),
  ]);
  assert.equal(cancelled.status(), 200);
  const receipt = await cancelled.json();
  assert.equal(receipt.settlement.amount, total);
  await shop.getByText(`Order #${orderId} was cancelled.`).waitFor();
  await shop.reload();
  await entry.getByText('Cancelled', { exact: true }).waitFor();
  assert.equal(await entry.getByRole('button', { name: 'Cancel order' }).count(), 0);

  const again = await cancel(shop);
  assert.deepEqual(await again.json(), receipt);
  const replay = await shop.request.post('/api/checkout', { headers: { Origin: origin }, data: checkout });
  assert.equal(replay.status(), 201);
  assert.deepEqual(await replay.json(), { ...original, order: { ...original.order, status: 'cancelled' } });
  assert.deepEqual(await count(), { stockQuantity: 5, salesCount: 0 });
  assert.equal(await db.mockSettlement.count({ where: { orderId } }), 1);
  assert.equal(await db.order.count(), 1);
  assert.equal(inbox.length, 1);

  await entry.getByRole('link', { name: 'View invoice' }).click();
  await shop.getByRole('heading', { name: invoiceNumber }).waitFor();
  const pdf = shop.getByRole('link', { name: 'View PDF invoice' });
  assert.equal(await pdf.getAttribute('href'), invoicePath + '/pdf');
  assert.deepEqual(await (await shop.request.get(invoicePath)).json(), invoice);
  const download = await shop.request.get(invoicePath + '/pdf');
  assert.equal(download.status(), 200);
  assert.match(download.headers()['content-type'], /^application\/pdf/);
  const reader = getDocument({ data: new Uint8Array(await download.body()) });
  try {
    const document = await reader.promise;
    const content = await (await document.getPage(1)).getTextContent();
    const rendered = content.items.map(item => item.str).join(' ');
    for (const expected of [invoiceNumber, lamp.name, total + ' TRY']) assert.ok(rendered.includes(expected));
  } finally {
    await reader.destroy();
  }

  await signIn(other, rival, '/orders');
  await other.getByText('You have no orders yet.').waitFor();
  assert.equal((await cancel(other)).status(), 404);
  await signIn(admin, manager, '/admin/deliveries');
  const delivery = admin.getByTestId('delivery-' + orderId);
  await delivery.getByText('Cancelled', { exact: true }).waitFor();
  assert.equal(await delivery.getByRole('button', { name: /Mark/ }).count(), 0);
  assert.equal((await cancel(admin)).status(), 403);

  const second = await shop.request.post('/api/checkout', { headers: { Origin: origin }, data: {
    idempotencyKey: randomUUID(), items: [{ productId: last.id, quantity: 1 }], paymentToken: 'mock_approve',
  } });
  assert.equal(second.status(), 201);
  const secondId = (await second.json()).order.orderId;
  await admin.reload();
  const secondDelivery = admin.getByTestId('delivery-' + secondId);
  await shop.goto('/orders');
  for (const [action, label] of [['Mark in transit', 'In transit'], ['Mark delivered', 'Delivered']]) {
    await secondDelivery.getByRole('button', { name: action }).click();
    await secondDelivery.getByText(label, { exact: true }).waitFor();
    await shop.reload();
    const secondEntry = shop.getByTestId('order-' + secondId);
    await secondEntry.getByText(label, { exact: true }).waitFor();
    assert.equal(await secondEntry.getByRole('button', { name: 'Cancel order' }).count(), 0);
    const denied = await shop.request.post(`/api/orders/${secondId}/cancel`, {
      headers: { Origin: origin }, data: {},
    });
    assert.equal(denied.status(), 409);
  }
  assert.equal(await db.mockSettlement.count(), 1);
});
