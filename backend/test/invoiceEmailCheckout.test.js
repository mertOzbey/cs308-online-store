import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { createApp } from '../src/app.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createInvoiceEmailService } from '../src/invoiceEmailService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db } = useTestDatabase();
const authConfig = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
let available = false;
let server;
let base;
let cookie;
let buyer;
let product;
let sends = 0;

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('SMTP outage preserves order history and retry does not consume stock twice', async () => {
  buyer = await db.user.create({ data: {
    name: 'Mail Checkout',
    email: 'mail-checkout@example.test',
    taxId: randomUUID(),
    passwordHash: 'test-only-hash',
    homeAddress: 'Fatura Caddesi 96, İstanbul',
  } });
  product = await db.product.create({ data: {
    name: 'Demo Serum', model: 'DS-96', serialNumber: randomUUID(),
    description: 'Mail checkout test', stockQuantity: 5, price: '20.00',
    warrantyStatus: '24 months', distributorInformation: 'Sulina',
    category: { create: { name: randomUUID() } },
  } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: {
    tokenHash: createHash('sha256').update(token).digest('hex'),
    userId: buyer.id,
    expiresAt: new Date(Date.now() + 300000),
  } });
  cookie = `${authConfig.cookieName}=${token}`;
  const invoiceEmailService = createInvoiceEmailService({
    db,
    from: 'no-reply@sulina.test',
    transport: { sendMail: async () => {
      sends += 1;
      if (!available) throw new Error('test SMTP unavailable');
    } },
  });
  server = createApp(db, { authConfig, invoiceEmailService }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;

  const idempotencyKey = randomUUID();
  const body = {
    idempotencyKey,
    paymentToken: 'mock_approve',
    items: [{ productId: product.id, quantity: 2 }],
  };
  const postCheckout = () => fetch(base + '/api/checkout', {
    method: 'POST',
    headers: {
      Origin: authConfig.allowedOrigins[0],
      Cookie: cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const firstResponse = await postCheckout();
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json();
  assert.equal(first.invoiceEmail.status, 'failed');
  assert.equal(first.invoiceEmail.invoiceNumber, first.order.invoiceNumber);
  assert.deepEqual(await db.product.findUnique({
    where: { id: product.id }, select: { stockQuantity: true, salesCount: true },
  }), { stockQuantity: 3, salesCount: 2 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
  const history = await fetch(base + '/api/orders', { headers: { Cookie: cookie } });
  assert.equal(history.status, 200);
  assert.equal((await history.json())[0].invoiceNumber, first.order.invoiceNumber);

  available = true;
  const retryResponse = await postCheckout();
  assert.equal(retryResponse.status, 201);
  const retry = await retryResponse.json();
  assert.equal(retry.invoiceEmail.status, 'sent');
  assert.equal(retry.invoiceEmail.invoiceNumber, first.order.invoiceNumber);
  assert.equal(retry.order.orderId, first.order.orderId);
  assert.deepEqual(await db.product.findUnique({
    where: { id: product.id }, select: { stockQuantity: true, salesCount: true },
  }), { stockQuantity: 3, salesCount: 2 });
  assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
  assert.equal(sends, 2);

  const explicitRetry = await fetch(
    `${base}/api/invoices/${encodeURIComponent(first.order.invoiceNumber)}/email`,
    { method: 'POST', headers: { Cookie: cookie, Origin: authConfig.allowedOrigins[0] } },
  );
  assert.equal(explicitRetry.status, 200);
  assert.equal((await explicitRetry.json()).invoiceEmail.status, 'sent');
  assert.equal(sends, 2);
});
