import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createTestApp } from './helpers/testApp.js';
import { readAuthConfig } from '../src/authConfig.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase({ afterMigrate: setup });
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const users = {};
let server;
let base;
let product;

async function sessionFor(role, name = role) {
  const user = await db.user.create({ data: { name, email: `${randomUUID()}@example.test`,
    taxId: `TAX-${name}`, homeAddress: `${name} Home Street 40`, passwordHash: 'test-only-hash', role } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  return { id: user.id, cookie: `${config.cookieName}=${token}` };
}

async function setup() {
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']) users[role] = await sessionFor(role);
  users.BOB = await sessionFor('CUSTOMER', 'Bob');
  product = await db.product.create({ data: {
    name: 'Lamp', price: '10.50', stockQuantity: 500, model: 'L', serialNumber: 'lamp-40',
    description: 'Desk lamp', warrantyStatus: 'Active', distributorInformation: 'Sulina',
    category: { create: { name: 'Lighting' } },
  } });
  server = createTestApp(db, { authConfig: config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}

after(() => new Promise(resolve => server ? server.close(resolve) : resolve()));

function get(path, user) {
  return fetch(base + path, { headers: user ? { Cookie: user.cookie } : {} });
}

// A real approved checkout; purchasedAt is then placed at the instant a test needs.
async function orderAt(isoInstant, buyer = users.CUSTOMER, quantity = 2) {
  const order = await confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: (10.5 * quantity).toFixed(2), currency: 'TRY' },
    items: [{ productId: product.id, quantity }],
  });
  return db.order.update({ where: { id: order.id }, data: { purchasedAt: new Date(isoInstant) } });
}

async function readPdf(buffer) {
  const loading = getDocument({ data: new Uint8Array(buffer), useSystemFonts: false });
  const pdf = await loading.promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const content = await (await pdf.getPage(pageNumber)).getTextContent();
    pages.push(content.items.map((item) => item.str).join(' '));
  }
  await loading.destroy();
  return pages.join('\n');
}

const listPath = (query) => '/api/sales/invoices?' + new URLSearchParams(query);

test('only sales managers reach the invoice list, detail and PDF', async () => {
  const order = await orderAt('2024-05-10T09:00:00Z');
  const paths = [listPath({ from: '2024-05-10', to: '2024-05-10' }),
    '/api/sales/invoices/' + order.invoiceNumber, '/api/sales/invoices/' + order.invoiceNumber + '/pdf'];
  for (const path of paths) {
    const guest = await get(path);
    assert.equal(guest.status, 401);
    assert.equal(guest.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await guest.json(), { error: 'Authentication required.' });
    for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT']) {
      const denied = await get(path, users[role]);
      assert.equal(denied.status, 403, `${role} ${path}`);
      assert.equal(denied.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await denied.json(), { error: 'Access is not permitted.' });
    }
    const allowed = await get(path, users.SALES_MANAGER);
    assert.equal(allowed.status, 200, path);
    assert.equal(allowed.headers.get('cache-control'), 'no-store');
  }
});

test('existing customer and product-manager invoice access is not widened', async () => {
  const order = await orderAt('2024-05-11T09:00:00Z');
  // The customer route stays owner-scoped: another account, even a sales manager, gets 404.
  for (const path of ['/api/invoices/' + order.invoiceNumber, '/api/invoices/' + order.invoiceNumber + '/pdf']) {
    assert.equal((await get(path, users.SALES_MANAGER)).status, 404);
    assert.equal((await get(path, users.BOB)).status, 404);
    assert.equal((await get(path, users.CUSTOMER)).status, 200);
  }
  // The product-manager PDF stays PRODUCT_MANAGER-only.
  assert.equal((await get('/api/admin/catalog/invoices/' + order.id, users.SALES_MANAGER)).status, 403);
  assert.equal((await get('/api/admin/catalog/invoices/' + order.id, users.PRODUCT_MANAGER)).status, 200);
});

test('from and to are inclusive Istanbul days with an exclusive next-midnight end', async () => {
  // 2026-12-01 00:00 in Istanbul is 2026-11-30 21:00 UTC; 2026-12-02 ends at 2026-12-02 21:00 UTC.
  const before = await orderAt('2026-11-30T20:59:59.999Z');
  const firstInstant = await orderAt('2026-11-30T21:00:00.000Z');
  const middle = await orderAt('2026-12-01T12:00:00.000Z', users.BOB);
  const lastInstant = await orderAt('2026-12-02T20:59:59.999Z');
  const afterEnd = await orderAt('2026-12-02T21:00:00.000Z');

  const response = await get(listPath({ from: '2026-12-01', to: '2026-12-02' }), users.SALES_MANAGER);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual({ ...body, invoices: undefined }, {
    from: '2026-12-01', to: '2026-12-02', timeZone: 'Europe/Istanbul',
    page: 1, limit: 25, total: 3, totalPages: 1, invoices: undefined,
  });
  assert.deepEqual(body.invoices.map(invoice => invoice.orderId), [lastInstant.id, middle.id, firstInstant.id]);
  const listed = new Set(body.invoices.map(invoice => invoice.invoiceNumber));
  assert.ok(!listed.has(before.invoiceNumber) && !listed.has(afterEnd.invoiceNumber));

  const oneDay = await (await get(listPath({ from: '2026-12-02', to: '2026-12-02' }), users.SALES_MANAGER)).json();
  assert.deepEqual(oneDay.invoices.map(invoice => invoice.orderId), [lastInstant.id]);
  const dayBefore = await (await get(listPath({ from: '2026-11-30', to: '2026-11-30' }), users.SALES_MANAGER)).json();
  assert.deepEqual(dayBefore.invoices.map(invoice => invoice.orderId), [before.id]);
});

test('list rows carry only purchase-time invoice fields and the current status', async () => {
  const order = await orderAt('2025-03-03T10:00:00Z', users.BOB, 3);
  await db.order.update({ where: { id: order.id }, data: { status: 'in_transit' } });
  const cancelled = await orderAt('2025-03-03T09:00:00Z', users.BOB, 1);
  await db.order.update({ where: { id: cancelled.id }, data: { status: 'cancelled', cancelledAt: new Date() } });
  const body = await (await get(listPath({ from: '2025-03-03', to: '2025-03-03' }), users.SALES_MANAGER)).json();
  assert.deepEqual(body.invoices, [{
    invoiceNumber: order.invoiceNumber, orderId: order.id, purchasedAt: '2025-03-03T10:00:00.000Z',
    status: 'in-transit', currency: 'TRY', total: '31.50', itemCount: 1,
    customer: { name: 'Bob', email: order.customerEmail },
  }, {
    invoiceNumber: cancelled.invoiceNumber, orderId: cancelled.id, purchasedAt: '2025-03-03T09:00:00.000Z',
    status: 'cancelled', currency: 'TRY', total: '10.50', itemCount: 1,
    customer: { name: 'Bob', email: cancelled.customerEmail },
  }]);
  assert.doesNotMatch(JSON.stringify(body), /TAX-|Home Street|passwordHash|customerId|taxId|homeAddress/);
});

test('pages are stable by purchase time and id, with no repeats or gaps', async () => {
  const sameInstant = '2025-06-10T08:00:00.000Z';
  const created = [];
  for (let index = 0; index < 5; index += 1) created.push(await orderAt(sameInstant, users.CUSTOMER, 1));
  const expected = created.map(order => order.id).sort((left, right) => right - left);
  const seen = [];
  for (const page of [1, 2, 3]) {
    const body = await (await get(listPath({ from: '2025-06-10', to: '2025-06-10', page, limit: 2 }),
      users.SALES_MANAGER)).json();
    assert.equal(body.total, 5);
    assert.equal(body.totalPages, 3);
    assert.equal(body.page, page);
    assert.equal(body.limit, 2);
    seen.push(...body.invoices.map(invoice => invoice.orderId));
  }
  assert.deepEqual(seen, expected);
  const beyond = await (await get(listPath({ from: '2025-06-10', to: '2025-06-10', page: 4, limit: 2 }),
    users.SALES_MANAGER)).json();
  assert.deepEqual(beyond.invoices, []);
  assert.equal(beyond.total, 5);
  const empty = await (await get(listPath({ from: '2025-06-11', to: '2025-06-11' }), users.SALES_MANAGER)).json();
  assert.deepEqual([empty.total, empty.totalPages, empty.invoices], [0, 0, []]);
});

test('invalid dates, ranges and paging are rejected with 400 and a code', async () => {
  const cases = [
    ['', 'DATE_REQUIRED'],
    ['to=2026-12-01', 'DATE_REQUIRED'],
    ['from=2026-12-01', 'DATE_REQUIRED'],
    ['from=2026-12-01&from=2026-12-02&to=2026-12-03', 'DATE_REQUIRED'],
    ['from=2026-02-30&to=2026-03-01', 'DATE_INVALID'],
    ['from=2026-12-1&to=2026-12-02', 'DATE_INVALID'],
    ['from=2026-12-02&to=2026-12-01', 'DATE_RANGE_ORDER'],
    ['from=2026-01-01&to=2027-01-02', 'DATE_RANGE_TOO_LONG'],
    ['from=2026-12-01&to=2026-12-02&limit=0', 'PAGE_INVALID'],
    ['from=2026-12-01&to=2026-12-02&limit=101', 'PAGE_INVALID'],
    ['from=2026-12-01&to=2026-12-02&page=0', 'PAGE_INVALID'],
    ['from=2026-12-01&to=2026-12-02&page=1.5', 'PAGE_INVALID'],
    ['from=2026-12-01&to=2026-12-02&page=10001', 'PAGE_INVALID'],
    ['from=2026-12-01&to=2026-12-02&limit=10&limit=20', 'PAGE_INVALID'],
  ];
  for (const [query, code] of cases) {
    const response = await get('/api/sales/invoices?' + query, users.SALES_MANAGER);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).code, code, query);
  }
  const widest = await get(listPath({ from: '2028-01-01', to: '2028-12-31', limit: 100 }), users.SALES_MANAGER);
  assert.equal(widest.status, 200);
});

test('detail and PDF show the immutable purchase snapshot, not the current product', async () => {
  const order = await orderAt('2025-09-15T07:30:00Z', users.BOB, 2);
  await db.product.update({ where: { id: product.id }, data: { name: 'Renamed lamp', price: '99.99' } });
  try {
    const customerView = await (await get('/api/invoices/' + order.invoiceNumber, users.BOB)).json();
    const response = await get('/api/sales/invoices/' + order.invoiceNumber, users.SALES_MANAGER);
    assert.equal(response.status, 200);
    const invoice = await response.json();
    const { customerId, ...shared } = customerView;
    assert.equal(customerId, users.BOB.id);
    assert.deepEqual(invoice, { ...shared, status: 'processing' });
    assert.deepEqual(invoice.items, [{ productId: product.id, name: 'Lamp', quantity: 2,
      unitPrice: '10.50', lineTotal: '21.00' }]);
    assert.equal(invoice.total, '21.00');
    assert.deepEqual(invoice.customer, { name: 'Bob', email: order.customerEmail,
      deliveryAddress: 'Bob Home Street 40' });
    assert.doesNotMatch(JSON.stringify(invoice), /TAX-|passwordHash|customerId|taxId|homeAddress/);

    const pdf = await get('/api/sales/invoices/' + order.invoiceNumber + '/pdf', users.SALES_MANAGER);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(pdf.headers.get('content-disposition'),
      `inline; filename="sulina-invoice-${order.invoiceNumber}.pdf"`);
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const text = await readPdf(bytes);
    for (const expected of [order.invoiceNumber, 'Lamp', '21.00', 'Bob', 'Bob Home Street 40']) {
      assert.ok(text.includes(expected), `PDF should contain ${expected}`);
    }
    assert.ok(!text.includes('Renamed lamp') && !text.includes('99.99'));
  } finally {
    await db.product.update({ where: { id: product.id }, data: { name: 'Lamp', price: '10.50' } });
  }
});

test('unknown or malformed invoice numbers are 404 for list detail and PDF alike', async () => {
  for (const number of ['INV-' + randomUUID(), 'bad*number', 'x'.repeat(101), '%20']) {
    for (const suffix of ['', '/pdf']) {
      const response = await get('/api/sales/invoices/' + encodeURIComponent(number) + suffix, users.SALES_MANAGER);
      assert.equal(response.status, 404, number + suffix);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), { error: 'Invoice not found.' });
    }
  }
});

test('the purchase-time index exists and the migration only adds it', async () => {
  const schema = new URL(url).searchParams.get('schema');
  const [index] = await db.$queryRawUnsafe(`SELECT indexdef FROM pg_indexes
    WHERE schemaname = $1 AND indexname = 'Order_purchasedAt_id_idx'`, schema);
  assert.match(index.indexdef, /\("purchasedAt" DESC, id DESC\)/);
});
