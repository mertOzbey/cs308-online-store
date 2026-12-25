import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { createNotificationDispatcher } from '../src/notificationOutbox.js';
import { createSmtpTransport, readSmtpConfig } from '../src/smtpConfig.js';
import { localDateKey } from '../src/localDateRange.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

// CS308-3DAY-06 final acceptance for SCRUM-24, 38, 39, 40, 41, 42, 43, 44 and 45:
// one PostgreSQL store, a real Chrome per account, loopback SMTP only.
test('first-half acceptance: campaign, favorite mail, purchase, return refund, cancellation, invoices and report', async t => {
  const { origin, browser, inbox, notifications, smtpPort } = await startDemo(t, db);
  const { buyer, rival, manager, lamp } = await seedDemo(db);
  const staff = async (name, role) => db.user.create({ data: { name, role, email: name + '@example.test',
    passwordHash: buyer.passwordHash, taxId: name, homeAddress: 'Demo Street 105' } });
  const sales = await staff('sales', 'SALES_MANAGER');
  const support = await staff('support', 'SUPPORT_AGENT');
  await db.product.update({ where: { id: lamp.id }, data: { price: '100.00', stockQuantity: 10, salesCount: 0 } });
  const counters = () => db.product.findUniqueOrThrow({ where: { id: lamp.id },
    select: { price: true, stockQuantity: true, salesCount: true } })
    .then(row => ({ price: row.price.toFixed(2), stockQuantity: row.stockQuantity, salesCount: row.salesCount }));
  const write = (page, path, data = {}) => page.request.post(path, { headers: { Origin: origin }, data });
  const mails = subject => inbox.filter(message => message.subject === subject);
  async function until(read, expected) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (JSON.stringify(await read()) === JSON.stringify(expected)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.deepEqual(await read(), expected);
  }

  async function open(account, path) {
    const page = await browser.newPage({ baseURL: origin });
    page.setDefaultTimeout(10000);
    await page.route('https://fonts.googleapis.com/**', route => route.abort());
    await page.route('https://fonts.gstatic.com/**', route => route.abort());
    await page.goto('/login');
    await page.getByLabel('Email address').fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => url.pathname !== '/login');
    if (path) await page.goto(path);
    return page;
  }
  // Five separate browser contexts: each has its own session cookie.
  const shop = await open(buyer, '/products?q=Demo%20Lamp');
  const other = await open(rival, '/orders');
  const admin = await open(manager, '/admin/deliveries');
  const desk = await open(sales, '/sales');
  const help = await open(support);

  // SCRUM-38/39: only the customer who saved the product as a favorite is mailed about the 100 -> 75 campaign.
  await shop.getByRole('button', { name: 'Add to favorites — ' + lamp.name }).click();
  await shop.getByRole('button', { name: 'Remove from favorites — ' + lamp.name }).waitFor();
  const row = desk.locator('li', { has: desk.getByRole('heading', { name: lamp.name }) });
  await row.getByLabel('Include in discount selection').check();
  await desk.getByLabel('Discount rate (%)').fill('25');
  await desk.getByRole('button', { name: /Apply to 1 product/ }).click();
  await desk.getByRole('button', { name: 'Confirm' }).click();
  await desk.getByRole('status').filter({ hasText: 'Discount applied at 25.00% on 1 product(s).' }).waitFor();
  await desk.getByText('25.00% · 1 product(s)').waitFor();
  await until(counters, { price: '75.00', stockQuantity: 10, salesCount: 0 });
  assert.equal((await notifications.dispatchBatch()).sent, 1);
  const [digest] = mails('Sulina discounts on your favorites');
  assert.deepEqual(digest.to.value.map(address => address.address), [buyer.email]);
  assert.match(digest.text, /75\.00/);
  assert.equal(inbox.filter(message => message.to.value.some(address => address.address === rival.email)).length, 0);

  // Purchase at 75.00, then the campaign ends and the catalog price returns to 100.00.
  await shop.goto('/products/' + lamp.id);
  await shop.getByText('₺75,00').waitFor();
  await shop.getByText('25% off').waitFor();
  await shop.getByRole('button', { name: 'Add to cart' }).click();
  await shop.getByRole('link', { name: 'Cart with 1 items' }).waitFor();
  await shop.getByRole('button', { name: 'Add to cart' }).click();
  await shop.getByRole('link', { name: 'Cart with 2 items' }).waitFor();
  await shop.goto('/checkout');
  const card = shop.getByLabel('Test card number');
  await card.fill('4242 4242 4242 4242');
  const [payment] = await Promise.all([shop.waitForResponse(r => r.url() === origin + '/api/checkout'), card.press('Enter')]);
  assert.equal(payment.status(), 201);
  const { order } = await payment.json();
  assert.equal(order.total, '150.00');
  const invoicePath = '/api/invoices/' + encodeURIComponent(order.invoiceNumber);
  const invoice = await (await shop.request.get(invoicePath)).json();
  assert.equal(invoice.items[0].unitPrice, '75.00');
  await desk.reload();
  await desk.getByRole('button', { name: 'End campaign' }).click();
  await desk.getByRole('button', { name: 'Confirm' }).click();
  await desk.getByRole('status').filter({ hasText: 'Discount campaign ended' }).waitFor();
  await until(counters, { price: '100.00', stockQuantity: 8, salesCount: 2 });

  // SCRUM-42/43/44/45: delivery, a selective return of 1 of 2, approve, receive, refund at the paid 75.00.
  const delivery = admin.getByTestId('delivery-' + order.orderId);
  await admin.reload();
  await delivery.getByRole('button', { name: 'Mark in transit' }).click();
  await delivery.getByRole('button', { name: 'Mark delivered' }).click();
  await delivery.getByText('Delivered', { exact: true }).waitFor();
  await shop.goto('/orders');
  const entry = shop.getByTestId('order-' + order.orderId);
  await entry.getByLabel('Return quantity').fill('1');
  await entry.getByRole('button', { name: 'Request return' }).click();
  await entry.getByText('pending', { exact: true }).waitFor();
  const request = await db.returnRequest.findFirstOrThrow({ where: { orderId: order.orderId } });
  const refundPath = `/api/sales/returns/${request.id}/refund`;
  assert.equal((await write(other, refundPath)).status(), 403);
  assert.equal((await other.request.get(`/api/orders/${order.orderId}/returns`)).status(), 404);
  await desk.getByRole('navigation', { name: 'Sales management' }).getByRole('link', { name: 'Returns' }).click();
  await desk.getByRole('button', { name: 'Approve', exact: true }).click();
  await desk.getByLabel('Physical item received').check();
  await desk.getByRole('button', { name: 'Confirm receipt' }).click();
  await desk.getByRole('button', { name: 'Refund', exact: true }).click();
  const [refunded] = await Promise.all([desk.waitForResponse(r => r.url() === origin + refundPath),
    desk.getByRole('button', { name: 'Confirm refund' }).click()]);
  assert.equal(refunded.status(), 200);
  const receipt = await refunded.json();
  assert.equal(receipt.refund.amount, '75.00');
  await desk.getByRole('status').filter({ hasText: 'Refund confirmed' }).waitFor();
  assert.deepEqual(await write(desk, refundPath).then(r => r.json()), receipt);
  assert.deepEqual(await counters(), { price: '100.00', stockQuantity: 9, salesCount: 1 });
  assert.deepEqual(await (await shop.request.get(invoicePath)).json(), invoice);
  assert.equal((await shop.request.get(invoicePath + '/pdf')).status(), 200);

  // The refund mail first fails at SMTP, then is retried after the backoff and sent once.
  const failing = createNotificationDispatcher({ db, from: 'shop@example.test',
    transport: { sendMail: async () => { throw Object.assign(new Error('connect refused'), { code: 'ECONNREFUSED' }); } } });
  assert.deepEqual(await failing.dispatchBatch(), { enabled: true, claimed: 1, sent: 0, failed: 1, superseded: 0 });
  assert.equal(mails('Your Sulina refund was confirmed').length, 0);
  assert.equal((await notifications.dispatchBatch()).claimed, 0); // still waiting for the retry time
  const later = createNotificationDispatcher({ db, clock: () => new Date(Date.now() + 31000),
    transport: createSmtpTransport(readSmtpConfig({ SMTP_MODE: 'test', SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpPort), SMTP_FROM: 'shop@example.test' })),
    from: 'shop@example.test' });
  assert.equal((await later.dispatchBatch()).sent, 1);
  const refundMails = mails('Your Sulina refund was confirmed');
  assert.equal(refundMails.length, 1);
  assert.deepEqual(refundMails[0].to.value.map(address => address.address), [buyer.email]);
  assert.match(refundMails[0].text, /Quantity: 1/);
  assert.match(refundMails[0].text, /75\.00 TRY/);
  assert.ok(refundMails[0].text.includes(receipt.refund.reference));
  assert.equal((await later.dispatchBatch()).claimed, 0);

  // SCRUM-24: the rival's processing order is cancelled once; the manager's delivery view is terminal.
  const placed = await write(other, '/api/checkout', { idempotencyKey: randomUUID(),
    items: [{ productId: lamp.id, quantity: 1 }], paymentToken: 'mock_approve' });
  assert.equal(placed.status(), 201);
  const second = (await placed.json()).order;
  assert.equal(second.total, '100.00');
  assert.deepEqual(await counters(), { price: '100.00', stockQuantity: 8, salesCount: 2 });
  assert.equal((await write(shop, `/api/orders/${second.orderId}/cancel`)).status(), 404);
  await other.goto('/orders');
  const rivalEntry = other.getByTestId('order-' + second.orderId);
  await rivalEntry.getByRole('button', { name: 'Cancel order' }).click();
  const [cancelled] = await Promise.all([
    other.waitForResponse(r => r.url() === origin + `/api/orders/${second.orderId}/cancel`),
    other.getByRole('dialog', { name: `Cancel order #${second.orderId}?` }).getByRole('button', { name: 'Confirm cancellation' }).click(),
  ]);
  assert.equal(cancelled.status(), 200);
  const voidReceipt = await cancelled.json();
  assert.deepEqual(await write(other, `/api/orders/${second.orderId}/cancel`).then(r => r.json()), voidReceipt);
  assert.deepEqual(await counters(), { price: '100.00', stockQuantity: 9, salesCount: 1 });
  await admin.reload();
  const terminal = admin.getByTestId('delivery-' + second.orderId);
  await terminal.getByText('Cancelled', { exact: true }).waitFor();
  assert.equal(await terminal.getByRole('button', { name: /Mark/ }).count(), 0);
  const moved = await admin.request.patch(`/api/deliveries/${second.orderId}/status`,
    { headers: { Origin: origin }, data: { status: 'in-transit' } });
  assert.equal(moved.status(), 409);
  const ledger = await db.mockSettlement.findMany({ orderBy: { id: 'asc' }, select: { kind: true, orderId: true, amount: true } });
  assert.deepEqual(ledger.map(entry => [entry.kind, entry.orderId, entry.amount.toFixed(2)]),
    [['RETURN_REFUND', order.orderId, '75.00'], ['CANCEL_VOID', second.orderId, '100.00']]);

  // Role and owner boundaries across the new sales surfaces.
  const today = localDateKey(new Date());
  const yesterday = localDateKey(new Date(Date.now() - 86_400_000));
  const period = `from=${yesterday}&to=${today}`;
  for (const page of [shop, other, admin, help]) {
    for (const path of ['/api/sales/invoices?' + period, '/api/sales/reports?' + period, '/api/sales/returns']) {
      assert.equal((await page.request.get(path)).status(), 403, path);
    }
  }
  assert.equal((await other.request.get(invoicePath)).status(), 404);
  assert.equal((await help.request.get('/api/deliveries')).status(), 403);

  // SCRUM-40: both customers' invoices for the period, the purchase snapshot and its PDF.
  await desk.getByRole('link', { name: 'Invoices' }).click();
  await desk.getByLabel('From', { exact: true }).fill(yesterday);
  await desk.getByLabel('To', { exact: true }).fill(today);
  await desk.getByRole('button', { name: 'Show invoices' }).click();
  await desk.getByText(`2 invoices from ${yesterday} to ${today} · page 1 of 1`).waitFor();
  await desk.getByRole('row', { name: new RegExp(second.invoiceNumber) }).getByText('Cancelled').waitFor();
  await desk.getByRole('button', { name: 'View invoice ' + order.invoiceNumber }).click();
  const panel = desk.getByRole('region', { name: 'Invoice ' + order.invoiceNumber });
  assert.match(await panel.getByRole('row', { name: /Demo Lamp/ }).textContent(), /75,00/);
  const pdf = await desk.request.get(await panel.getByRole('link', { name: 'Download PDF' }).getAttribute('href'));
  assert.equal(pdf.headers()['content-type'], 'application/pdf');

  // SCRUM-41: the screen shows exactly the API's ledger-based totals and one bar pair per day.
  const api = await (await desk.request.get('/api/sales/reports?' + period)).json();
  assert.deepEqual(api.totals, { grossRevenue: '250.00', voidedRevenue: '100.00', refundedRevenue: '75.00',
    netRevenue: '75.00', soldCost: '125.00', reversedCost: '87.50', netCost: '37.50', profit: '37.50',
    counts: { orders: 2, voids: 1, refunds: 1 } });
  await desk.getByRole('link', { name: 'Reports' }).click();
  await desk.getByRole('heading', { name: 'Revenue and profit' }).waitFor();
  await desk.getByLabel('From', { exact: true }).fill(yesterday);
  await desk.getByLabel('To', { exact: true }).fill(today);
  const [shown] = await Promise.all([desk.waitForResponse(r => {
    const url = new URL(r.url());
    return url.origin === origin && url.pathname === '/api/sales/reports' &&
      url.searchParams.get('from') === yesterday && url.searchParams.get('to') === today;
  }),
    desk.getByRole('button', { name: 'Show report' }).click()]);
  assert.deepEqual((await shown.json()).totals, api.totals);
  await desk.getByRole('status').filter({ hasText: `${yesterday} to ${today} in Istanbul time` }).waitFor();
  const lira = value => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(value);
  for (const key of ['grossRevenue', 'voidedRevenue', 'refundedRevenue', 'netRevenue', 'netCost', 'profit']) {
    assert.equal((await desk.getByTestId('total-' + key).textContent()).trim(), lira(api.totals[key]), key);
  }
  const chart = desk.getByTestId('daily-chart');
  assert.equal(await chart.locator('rect').count(), api.days.length * 2);
  for (const day of api.days) {
    assert.equal(await chart.locator(`g[data-date="${day.date}"] rect[data-series="profit"] title`).textContent(),
      `${day.date} Profit / loss: ${day.profit} TRY`);
  }
  assert.equal(mails('Sulina discounts on your favorites').length, 1);
  assert.equal(await db.notificationOutbox.count(), 2);
});
