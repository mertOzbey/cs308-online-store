import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

// SCRUM-40: a sales manager filters, pages, opens, prints and downloads invoices
// in a real browser against PostgreSQL; other roles cannot reach them.
test('sales invoices use Istanbul days, page across customers and keep the purchase snapshot', async t => {
  const { origin, browser } = await startDemo(t, db);
  const { buyer, rival, manager, lamp } = await seedDemo(db);
  const staff = async (name, role) => db.user.create({ data: { name, role, email: name + '@example.test',
    passwordHash: buyer.passwordHash, taxId: name, homeAddress: 'Demo Street 105' } });
  const sales = await staff('sales', 'SALES_MANAGER');
  const support = await staff('support', 'SUPPORT_AGENT');
  await db.product.update({ where: { id: lamp.id }, data: { price: '100.00', stockQuantity: 100 } });

  async function orderAt(customer, instant) {
    const order = await confirmApprovedOrder(db, { customerId: customer.id, idempotencyKey: randomUUID(),
      payment: { status: 'approved' }, quote: { amount: '100.00', currency: 'TRY' },
      items: [{ productId: lamp.id, quantity: 1 }] });
    return db.order.update({ where: { id: order.id }, data: { purchasedAt: new Date(instant) } });
  }
  // 2026-12-01 00:00 Istanbul = 2026-11-30T21:00Z; 2026-12-02 ends at 2026-12-02T21:00Z.
  const outside = await orderAt(rival, '2026-11-30T20:59:59.999Z');
  const first = await orderAt(buyer, '2026-11-30T21:00:00.000Z');
  const last = await orderAt(rival, '2026-12-02T20:59:59.999Z');
  const after = await orderAt(buyer, '2026-12-02T21:00:00.000Z');
  for (let index = 0; index < 25; index += 1) await orderAt(index % 2 ? buyer : rival, '2026-12-02T09:00:00.000Z');
  // A later catalog price change must not touch issued invoices.
  await db.product.update({ where: { id: lamp.id }, data: { price: '120.00' } });

  async function signIn(page, account) {
    await page.goto('/login');
    await page.getByLabel('Email address').fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => url.pathname !== '/login');
  }

  const desk = await browser.newPage({ baseURL: origin });
  await signIn(desk, sales);
  await desk.getByRole('navigation', { name: 'Sales management' }).getByRole('link', { name: 'Invoices' }).click();
  await desk.getByRole('heading', { name: 'Invoices', exact: true }).waitFor();
  await desk.getByLabel('From', { exact: true }).fill('2026-12-01');
  await desk.getByLabel('To', { exact: true }).fill('2026-12-02');
  const [listing] = await Promise.all([
    desk.waitForResponse(response => response.url().startsWith(origin + '/api/sales/invoices?')),
    desk.getByRole('button', { name: 'Show invoices' }).click(),
  ]);
  assert.equal(listing.headers()['cache-control'], 'no-store');
  await desk.getByText('27 invoices from 2026-12-01 to 2026-12-02 · page 1 of 2').waitFor();
  const numbersOnPage = () => desk.getByRole('button', { name: /^View invoice / }).allTextContents();
  const pageOne = await numbersOnPage();
  assert.equal(pageOne.length, 25);
  assert.equal(pageOne[0], last.invoiceNumber);
  await desk.getByRole('button', { name: 'Next page' }).click();
  await desk.getByText(/page 2 of 2/).waitFor();
  const pageTwo = await numbersOnPage();
  assert.equal(pageTwo.length, 2);
  assert.equal(pageTwo.at(-1), first.invoiceNumber);
  const listed = new Set([...pageOne, ...pageTwo]);
  assert.equal(listed.size, 27);
  assert.ok(!listed.has(outside.invoiceNumber) && !listed.has(after.invoiceNumber));
  const rows = desk.getByRole('row');
  assert.ok(await rows.filter({ hasText: 'buyer@example.test' }).count() > 0);

  await desk.getByRole('button', { name: 'View invoice ' + first.invoiceNumber }).click();
  const panel = desk.getByRole('region', { name: 'Invoice ' + first.invoiceNumber });
  await panel.getByText('Demo Street 105').waitFor();
  await panel.getByText('buyer@example.test').waitFor();
  const line = panel.getByRole('row', { name: /Demo Lamp/ });
  assert.match(await line.textContent(), /100,00/);
  assert.doesNotMatch(await panel.textContent(), /120,00/);
  // 21:00 UTC on 30 November is midnight of 1 December in Istanbul.
  await panel.getByText(/1 Dec 2026, 00:00/).waitFor();

  const href = await panel.getByRole('link', { name: 'Download PDF' }).getAttribute('href');
  assert.equal(await panel.getByRole('link', { name: 'Download PDF' }).getAttribute('download'),
    `sulina-invoice-${first.invoiceNumber}.pdf`);
  const pdf = await desk.request.get(href);
  assert.equal(pdf.status(), 200);
  assert.equal(pdf.headers()['content-type'], 'application/pdf');
  assert.equal((await pdf.body()).subarray(0, 5).toString(), '%PDF-');
  assert.equal(await panel.getByRole('link', { name: 'Open PDF' }).getAttribute('href'), href);
  await desk.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await panel.getByRole('button', { name: 'Print invoice' }).click();
  assert.equal(await desk.evaluate(() => window.__printed), 1);

  // The customer route stays owner-only, and no other role reaches sales invoices.
  const path = '/api/sales/invoices?from=2026-12-01&to=2026-12-02';
  const guest = await browser.newPage({ baseURL: origin });
  assert.equal((await guest.request.get(path)).status(), 401);
  for (const account of [buyer, manager, support]) {
    const page = await browser.newPage({ baseURL: origin });
    await signIn(page, account);
    await page.goto('/sales/invoices');
    await page.waitForURL(url => url.pathname !== '/sales/invoices');
    assert.equal(await page.getByRole('heading', { name: 'Invoices', exact: true }).count(), 0);
    assert.equal((await page.request.get(path)).status(), 403, account.email);
    assert.equal((await page.request.get('/api/sales/invoices/' + first.invoiceNumber + '/pdf')).status(), 403);
  }
  assert.equal((await desk.request.get('/api/invoices/' + first.invoiceNumber)).status(), 404);
});
