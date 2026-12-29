import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { hashPassword } from '../src/passwords.js';
import { localDateKey } from '../src/localDateRange.js';
import { RETURN_WINDOW_MS } from '../src/returnService.js';
import { password, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

// FINAL-06 hard acceptance (Course Project 1-18): one PostgreSQL store, every role in its own
// browser context, loopback SMTP only. Each step names the requirement it proves.
test('FINAL-06 final acceptance: store, manager, sales, return/refund, report and boundaries', async t => {
  const { origin, browser, inbox, notifications } = await startDemo(t, db);
  const passwordHash = await hashPassword(password);
  const account = (name, role, homeAddress) => db.user.create({ data: { name, role, passwordHash,
    email: name.toLowerCase().replaceAll(' ', '.') + '@example.test', taxId: name, homeAddress } });
  const buyer = await account('Final Buyer', 'CUSTOMER', 'Moda Caddesi 12, Kadikoy, Istanbul');
  const rival = await account('Final Rival', 'CUSTOMER', 'Bagdat Caddesi 7, Maltepe, Istanbul');
  const manager = await account('Final Manager', 'PRODUCT_MANAGER', 'Staff Street 1');
  const sales = await account('Final Sales', 'SALES_MANAGER', 'Staff Street 2');
  const support = await account('Final Support', 'SUPPORT_AGENT', 'Staff Street 3');
  const write = (page, path, data = {}, method = 'post') =>
    page.request[method](path, { headers: { Origin: origin }, data });
  const mails = subject => inbox.filter(message => message.subject === subject);
  async function until(read, expected) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (JSON.stringify(await read()) === JSON.stringify(expected)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.deepEqual(await read(), expected);
  }
  async function context() {
    const page = await browser.newPage({ baseURL: origin });
    page.setDefaultTimeout(10000);
    await page.route('https://fonts.googleapis.com/**', route => route.abort());
    await page.route('https://fonts.gstatic.com/**', route => route.abort());
    return page;
  }
  async function signIn(page, user) {
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => url.pathname !== '/login');
  }
  async function open(user, path) {
    const page = await context();
    await page.goto('/login');
    await signIn(page, user);
    await page.goto(path);
    return page;
  }

  // Project 10/17: four roles, each in a separate browser context with its own session cookie.
  const admin = await open(manager, '/admin');
  await admin.getByRole('heading', { name: 'Store management' }).waitFor();
  const desk = await open(sales, '/sales');
  const help = await open(support, '/support');
  await help.getByRole('heading', { name: 'Live conversations' }).waitFor();
  const other = await open(rival, '/orders');

  // Project 11/12: the product manager adds a category and a product with stock 5; the sales manager prices it.
  await admin.getByText('Manage categories').click();
  await admin.getByLabel('Category name').fill('Final Skincare');
  await admin.getByRole('button', { name: 'Add category' }).click();
  await admin.getByRole('status').filter({ hasText: 'Category added.' }).waitFor();
  await admin.getByText('Add product', { exact: true }).click();
  for (const [label, value] of [['Product name', 'Final Serum'], ['Model', 'FS-30'], ['Serial number', 'SUL-FINAL-0006'],
    ['Description', 'Hydrating niacinamide night serum'], ['Warranty status', 'Sealed, 24 months'],
    ['Distributor', 'Sulina Final Distribution']]) {
    await admin.getByLabel(label, { exact: true }).fill(value);
  }
  const category = await db.category.findFirstOrThrow({ where: { name: 'Final Skincare' } });
  await admin.locator('select[name="categoryId"]').selectOption(String(category.id));
  await admin.getByLabel('Stock quantity', { exact: true }).fill('5');
  await admin.getByRole('button', { name: 'Save product' }).click();
  await admin.getByRole('status').filter({ hasText: 'Product added. Awaiting a sales price.' }).waitFor();
  const serum = await db.product.findFirstOrThrow({ where: { serialNumber: 'SUL-FINAL-0006' } });
  assert.equal(serum.listingState, 'awaiting_price');
  await desk.reload();
  const card = desk.locator('li', { has: desk.getByRole('heading', { name: 'Final Serum' }) });
  await card.getByLabel('First price (TRY)').fill('100.00');
  await card.getByRole('button', { name: 'Publish with price' }).click();
  const counters = () => db.product.findUniqueOrThrow({ where: { id: serum.id } }).then(row =>
    ({ price: row.price.toFixed(2), stock: row.stockQuantity, sold: row.salesCount, state: row.listingState }));
  await until(counters, { price: '100.00', stock: 5, sold: 0, state: 'listed' });
  const soldOut = await db.product.create({ data: { name: 'Final Sold Out Toner', model: 'FT-0',
    serialNumber: 'SUL-FINAL-0000', description: 'Rose water toner, temporarily unavailable', stockQuantity: 0,
    price: '20.00', salesCount: 9, categoryId: category.id, warrantyStatus: 'Sealed', distributorInformation: 'Sulina' } });

  // Project 1/2/7: a guest browses the category, searches name and description, sorts and meets a sold-out item.
  const shop = await context();
  await shop.goto('/products');
  await shop.getByLabel('Category', { exact: true }).selectOption(String(category.id));
  const settled = count => shop.waitForFunction(n => document.querySelectorAll('.product-card').length === n &&
    document.querySelector('.product-grid')?.getAttribute('aria-busy') === 'false', count);
  const names = () => shop.locator('.product-card__name').allTextContents();
  await settled(2);
  for (const [sort, expected] of [['price_asc', [soldOut.name, serum.name]], ['price_desc', [serum.name, soldOut.name]],
    ['popularity', [soldOut.name, serum.name]]]) {
    await Promise.all([shop.waitForResponse(r => r.url().includes('/api/products?') &&
      new URL(r.url()).searchParams.get('sort') === sort), shop.getByLabel('Sort by').selectOption(sort)]);
    await settled(2);
    assert.deepEqual(await names(), expected, sort);
  }
  for (const [query, expected] of [['Final Serum', serum.name], ['niacinamide', serum.name], ['rose water', soldOut.name]]) {
    await Promise.all([shop.waitForResponse(r => r.url().includes('/api/products?') &&
      new URL(r.url()).searchParams.get('q') === query), shop.getByLabel('Search products', { exact: true }).fill(query)]);
    await settled(1);
    assert.deepEqual(await names(), [expected], query);
  }
  assert.ok(await shop.getByRole('button', { name: 'Sold out', exact: true }).isDisabled());
  const blocked = await write(shop, '/api/checkout', { idempotencyKey: randomUUID(), paymentToken: 'mock_approve',
    items: [{ productId: soldOut.id, quantity: 1 }] });
  assert.equal(blocked.status(), 401); // a guest cannot check out at all

  // Project 4: the guest cart (2 units) survives sign-in.
  await shop.goto('/products/' + serum.id);
  await shop.getByRole('button', { name: 'Add to cart' }).click();
  await shop.getByRole('link', { name: 'Cart with 1 items' }).waitFor();
  await shop.getByRole('button', { name: 'Add to cart' }).click();
  await shop.getByRole('link', { name: 'Cart with 2 items' }).click();
  await shop.getByRole('link', { name: 'Sign in to checkout' }).click();
  await signIn(shop, buyer);
  await shop.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
  await shop.getByText(serum.name, { exact: true }).waitFor();
  await shop.getByRole('link', { name: 'Cart with 2 items' }).waitFor();

  // Project 11/14: favorite, then a 25% campaign 100 -> 75; only the favoriting customer is mailed.
  await shop.goto('/products?q=Final%20Serum');
  await shop.getByRole('button', { name: 'Add to favorites — ' + serum.name }).click();
  await shop.getByRole('button', { name: 'Remove from favorites — ' + serum.name }).waitFor();
  await desk.reload();
  await card.getByLabel('Include in discount selection').check();
  await desk.getByLabel('Discount rate (%)').fill('25');
  await desk.getByRole('button', { name: /Apply to 1 product/ }).click();
  await desk.getByRole('button', { name: 'Confirm' }).click();
  await desk.getByRole('status').filter({ hasText: 'Discount applied at 25.00% on 1 product(s).' }).waitFor();
  await until(counters, { price: '75.00', stock: 5, sold: 0, state: 'listed' });
  assert.equal((await notifications.dispatchBatch()).sent, 1);
  assert.deepEqual(mails('Sulina discounts on your favorites').map(m => m.to.value.map(a => a.address)), [[buyer.email]]);

  // Project 3/4/15: a declined card changes nothing; the approved card buys 2 of 5 -> 3 and mails a PDF invoice.
  await shop.goto('/checkout');
  const cardField = shop.getByLabel('Test card number');
  const pay = async number => {
    await cardField.fill(number);
    const [response] = await Promise.all([shop.waitForResponse(r => r.url() === origin + '/api/checkout'), cardField.press('Enter')]);
    return response;
  };
  const declined = await pay('4000 0000 0000 0002');
  assert.equal(declined.status(), 402);
  assert.equal((await declined.json()).code, 'PAYMENT_DECLINED');
  assert.equal(await db.order.count(), 0);
  await until(counters, { price: '75.00', stock: 5, sold: 0, state: 'listed' });
  const approved = await pay('4242 4242 4242 4242');
  assert.equal(approved.status(), 201);
  const { order } = await approved.json();
  assert.equal(order.total, '150.00');
  await shop.getByRole('heading', { name: order.invoiceNumber }).waitFor();
  await until(counters, { price: '75.00', stock: 3, sold: 2, state: 'listed' });
  await until(() => inbox.filter(m => m.attachments.some(a => a.contentType === 'application/pdf')).length, 1);
  const invoiceMail = inbox.find(m => m.attachments.length);
  assert.deepEqual(invoiceMail.to.value.map(a => a.address), [buyer.email]);
  assert.equal(invoiceMail.attachments[0].filename, order.invoiceNumber + '.pdf');
  const invoicePath = '/api/invoices/' + encodeURIComponent(order.invoiceNumber);
  const invoice = await (await shop.request.get(invoicePath)).json();
  assert.equal(invoice.items[0].unitPrice, '75.00');
  await desk.reload();
  await desk.getByRole('button', { name: 'End campaign' }).click();
  await desk.getByRole('button', { name: 'Confirm' }).click();
  await desk.getByRole('status').filter({ hasText: 'Discount campaign ended' }).waitFor();
  await until(counters, { price: '100.00', stock: 3, sold: 2, state: 'listed' });

  // Project 5/14/17: reviews before delivery, another customer's invoice and wrong-role management are refused.
  const early = await write(shop, `/api/products/${serum.id}/ratings`, { rating: 5 });
  assert.equal(early.status(), 403);
  assert.deepEqual([await db.rating.count(), await db.comment.count()], [0, 0]);
  assert.equal((await write(shop, `/api/products/${serum.id}/comments`, { comment: 'Too early' })).status(), 403);
  assert.deepEqual([await db.rating.count(), await db.comment.count()], [0, 0]);
  assert.equal((await other.request.get(invoicePath)).status(), 404);
  assert.equal((await other.request.get(invoicePath + '/pdf')).status(), 404);
  const today = localDateKey(new Date());
  const yesterday = localDateKey(new Date(Date.now() - 86_400_000));
  const period = `from=${yesterday}&to=${today}`;
  for (const [page, path] of [[shop, '/api/admin/catalog/products'], [shop, '/api/deliveries'], [shop, '/api/sales/reports?' + period],
    [admin, '/api/sales/invoices?' + period], [admin, '/api/sales/returns'], [desk, '/api/admin/catalog/products'],
    [desk, '/api/deliveries'], [help, '/api/sales/reports?' + period], [help, '/api/admin/catalog/products']]) {
    assert.equal((await page.request.get(path)).status(), 403, path);
  }
  assert.equal((await write(shop, `/api/admin/catalog/products/${serum.id}/stock`,
    { stockQuantity: 99, previousQuantity: 3 }, 'patch')).status(), 403);
  assert.equal((await counters()).stock, 3);

  // Project 3/12: three delivery states, visible to the customer as they change.
  async function shows(label) {
    await shop.goto('/orders');
    await shop.getByTestId('order-' + order.orderId).getByText(label, { exact: true }).waitFor();
  }
  await shows('Processing');
  await admin.goto('/admin/deliveries');
  const delivery = admin.getByTestId('delivery-' + order.orderId);
  await delivery.getByRole('button', { name: 'Mark in transit' }).click();
  await delivery.getByText('In transit', { exact: true }).waitFor();
  await shows('In transit');
  await delivery.getByRole('button', { name: 'Mark delivered' }).click();
  await delivery.getByText('Delivered', { exact: true }).waitFor();
  await shows('Delivered');

  // Project 5/12: after delivery the rating counts immediately; the comment waits for manager approval.
  const comment = 'Final acceptance comment for order ' + order.orderId;
  await shop.goto('/products/' + serum.id);
  await shop.getByRole('button', { name: 'Rate 4 stars' }).click();
  await shop.getByLabel('Your comment').fill(comment);
  await shop.getByRole('button', { name: 'Submit review' }).click();
  await shop.getByText('Your comment is awaiting moderation.').waitFor();
  await shop.getByText('4.00 / 5').waitFor();
  const comments = () => other.request.get(`/api/products/${serum.id}/comments`).then(r => r.json())
    .then(list => list.map(entry => entry.comment ?? entry.body ?? entry.text));
  assert.deepEqual(await comments(), []);
  await admin.goto('/admin/moderation');
  await admin.getByRole('listitem').filter({ hasText: comment }).getByRole('button', { name: 'Approve' }).click();
  await admin.getByText('Comment approved successfully.').waitFor();
  await until(comments, [comment]);

  // Project 16: return 1 of the 2 bought at 75 after the campaign ended; refund 75 once, stock 3 -> 4.
  await shows('Delivered');
  const entry = shop.getByTestId('order-' + order.orderId);
  await entry.getByLabel('Return quantity').fill('1');
  await entry.getByRole('button', { name: 'Request return' }).click();
  await entry.getByText('pending', { exact: true }).waitFor();
  const request = await db.returnRequest.findFirstOrThrow({ where: { orderId: order.orderId } });
  const refundPath = `/api/sales/returns/${request.id}/refund`;
  assert.equal((await write(other, refundPath)).status(), 403);
  assert.equal((await write(desk, refundPath)).status(), 409); // not approved and received yet
  await desk.getByRole('navigation', { name: 'Sales management' }).getByRole('link', { name: 'Returns' }).click();
  await desk.getByRole('button', { name: 'Approve', exact: true }).click();
  await until(counters, { price: '100.00', stock: 3, sold: 2, state: 'listed' }); // approval alone does not restock
  await desk.getByLabel('Physical item received').check();
  await desk.getByRole('button', { name: 'Confirm receipt' }).click();
  await desk.getByRole('button', { name: 'Refund', exact: true }).click();
  const [refunded] = await Promise.all([desk.waitForResponse(r => r.url() === origin + refundPath),
    desk.getByRole('button', { name: 'Confirm refund' }).click()]);
  assert.equal(refunded.status(), 200);
  const receipt = await refunded.json();
  assert.equal(receipt.refund.amount, '75.00');
  const [again, racing] = await Promise.all([write(desk, refundPath), write(desk, refundPath)]);
  assert.deepEqual([await again.json(), await racing.json()], [receipt, receipt]);
  assert.deepEqual(await counters(), { price: '100.00', stock: 4, sold: 1, state: 'listed' });
  assert.equal(await db.mockSettlement.count({ where: { kind: 'RETURN_REFUND' } }), 1);
  assert.deepEqual(await (await shop.request.get(invoicePath)).json(), invoice);
  assert.equal((await notifications.dispatchBatch()).sent, 1);
  assert.equal((await notifications.dispatchBatch()).claimed, 0);
  const refundMails = mails('Your Sulina refund was confirmed');
  assert.equal(refundMails.length, 1);
  assert.deepEqual(refundMails[0].to.value.map(a => a.address), [buyer.email]);
  assert.match(refundMails[0].text, /75\.00 TRY/);
  assert.equal(await db.notificationOutbox.count(), 2);
  await shop.goto('/orders');
  await entry.getByText('Refunded amount: ₺75,00').waitFor();

  // Project 11: net sale 75 with a 50% cost gives 37.50 profit; the chart shows the API's numbers.
  const api = await (await desk.request.get('/api/sales/reports?' + period)).json();
  assert.deepEqual(api.totals, { grossRevenue: '150.00', voidedRevenue: '0.00', refundedRevenue: '75.00',
    netRevenue: '75.00', soldCost: '75.00', reversedCost: '37.50', netCost: '37.50', profit: '37.50',
    counts: { orders: 1, voids: 0, refunds: 1 } });
  await desk.getByRole('link', { name: 'Reports' }).click();
  await desk.getByLabel('From', { exact: true }).fill(yesterday);
  await desk.getByLabel('To', { exact: true }).fill(today);
  const [shown] = await Promise.all([desk.waitForResponse(r => new URL(r.url()).pathname === '/api/sales/reports' &&
    new URL(r.url()).searchParams.get('from') === yesterday), desk.getByRole('button', { name: 'Show report' }).click()]);
  assert.deepEqual((await shown.json()).totals, api.totals);
  const lira = value => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(value);
  for (const key of ['netRevenue', 'netCost', 'profit']) {
    assert.equal((await desk.getByTestId('total-' + key).textContent()).trim(), lira(api.totals[key]), key);
  }
  const day = api.days.find(d => d.profit !== '0.00');
  assert.equal(await desk.getByTestId('daily-chart').locator(`g[data-date="${day.date}"] rect[data-series="profit"] title`)
    .textContent(), `${day.date} Profit / loss: 37.50 TRY`);

  // Project 16: both sides of day 30 for two delivered orders of another product.
  const mask = await db.product.create({ data: { name: 'Final Boundary Mask', model: 'FB-1', serialNumber: 'SUL-FINAL-0030',
    description: 'Clay mask', stockQuantity: 10, price: '40.00', categoryId: category.id,
    warrantyStatus: 'Sealed', distributorInformation: 'Sulina' } });
  const buy = async (productId, page = other) => {
    const response = await write(page, '/api/checkout', { idempotencyKey: randomUUID(), paymentToken: 'mock_approve',
      items: [{ productId, quantity: 1 }] });
    assert.equal(response.status(), 201);
    return (await response.json()).order;
  };
  const now = Date.now();
  const inside = await buy(mask.id);
  const outside = await buy(mask.id);
  await db.order.update({ where: { id: inside.orderId }, data: { status: 'delivered', purchasedAt: new Date(now - RETURN_WINDOW_MS + 120_000) } });
  await db.order.update({ where: { id: outside.orderId }, data: { status: 'delivered', purchasedAt: new Date(now - RETURN_WINDOW_MS - 120_000) } });
  await other.goto('/orders');
  await other.getByTestId('order-' + inside.orderId).getByRole('button', { name: 'Request return' }).waitFor();
  await other.getByTestId('order-' + outside.orderId).getByText('This order is outside the return window or is not delivered.').waitFor();
  const late = await write(other, `/api/orders/${outside.orderId}/returns`, { productId: mask.id, qty: 1, idempotencyKey: randomUUID() });
  assert.equal(late.status(), 409);
  assert.equal((await late.json()).code, 'RETURN_INELIGIBLE');
  const inTime = await write(other, `/api/orders/${inside.orderId}/returns`, { productId: mask.id, qty: 1, idempotencyKey: randomUUID() });
  assert.equal(inTime.status(), 201);
  assert.equal(await db.returnRequest.count({ where: { orderId: outside.orderId } }), 0);

  // Project 14/18: cancellation and shipping race for the same processing order; exactly one wins.
  for (let round = 0; round < 3; round += 1) {
    const placed = await buy(mask.id);
    const before = (await db.product.findUniqueOrThrow({ where: { id: mask.id } })).stockQuantity;
    const [cancel, ship] = await Promise.all([write(other, `/api/orders/${placed.orderId}/cancel`),
      write(admin, `/api/deliveries/${placed.orderId}/status`, { status: 'in-transit' }, 'patch')]);
    assert.deepEqual([cancel.status(), ship.status()].sort(), [200, 409], `round ${round}`);
    const stored = await db.order.findUniqueOrThrow({ where: { id: placed.orderId } });
    const stock = (await db.product.findUniqueOrThrow({ where: { id: mask.id } })).stockQuantity;
    const voids = await db.mockSettlement.count({ where: { orderId: placed.orderId, kind: 'CANCEL_VOID' } });
    if (cancel.status() === 200) assert.deepEqual([stored.status, stock, voids], ['cancelled', before + 1, 1]);
    else assert.deepEqual([stored.status, stock, voids], ['in_transit', before, 0]);
  }

  // Project 17: losing the role takes effect on the existing session, and restoring it brings access back.
  await db.user.update({ where: { id: sales.id }, data: { role: 'CUSTOMER' } });
  assert.equal((await desk.request.get('/api/sales/reports?' + period)).status(), 403);
  await db.user.update({ where: { id: sales.id }, data: { role: 'SALES_MANAGER' } });
  assert.equal((await desk.request.get('/api/sales/reports?' + period)).status(), 200);

  // Project 6/14: the profile shows name, e-mail and home address, on desktop and on a phone-width screen.
  for (const width of [1280, 375]) {
    await shop.setViewportSize({ width, height: 860 });
    await shop.goto('/profile');
    const profile = shop.getByRole('region', { name: 'My profile' });
    for (const value of [buyer.name, buyer.email, buyer.homeAddress]) await profile.getByText(value, { exact: true }).waitFor();
    assert.equal(await profile.getByText(rival.homeAddress).count(), 0);
    for (const path of ['/products/' + serum.id, '/orders', '/profile']) {
      await shop.goto(path);
      await shop.locator('main, #root').first().waitFor();
      await shop.waitForLoadState('networkidle');
      const overflow = await shop.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${path} overflows by ${overflow}px at ${width}px`);
    }
  }
});
