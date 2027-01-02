import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { hashPassword } from '../src/passwords.js';
import { startDemo, password } from './helpers/demoStore.js';
import { media } from '../test/fixtures/supportMedia.js';

const { db } = useTestDatabase();

async function openDesk(t) {
  const suffix = randomUUID().slice(0, 8);
  const passwordHash = await hashPassword(password);
  const account = (name, role) => db.user.create({ data: {
    name: name + ' ' + suffix, email: name.toLowerCase() + '-' + suffix + '@example.test',
    passwordHash, role, taxId: 'Demo', homeAddress: 'Demo Street',
  } });
  const buyer = await account('AuditBuyer', 'CUSTOMER');
  const staff = await account('AuditAgent', 'SUPPORT_AGENT');
  const category = await db.category.create({ data: { name: 'Audit ' + suffix } });
  const product = await db.product.create({ data: {
    name: 'Audit Lamp ' + suffix, model: 'Demo', serialNumber: suffix,
    description: 'Isolated support regression fixture', stockQuantity: 5, price: '12.50',
    warrantyStatus: 'Demo', distributorInformation: 'Demo', categoryId: category.id,
  } });
  const { origin, browser } = await startDemo(t, db);
  const customer = await browser.newPage();
  const agent = await browser.newPage();
  const errors = [];
  agent.on('pageerror', error => errors.push(error.message));
  async function login(page, user) {
    await page.goto(origin + '/login');
    await page.getByLabel('Email address').fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  }
  await login(customer, buyer);
  await login(agent, staff);
  await agent.getByRole('heading', { name: 'Live conversations', exact: true }).waitFor();
  await customer.goto(origin + '/products');
  await customer.getByRole('button', { name: /^Live support/ }).click();
  await customer.getByText('Waiting for a support representative').waitFor();
  await agent.getByRole('button', { name: 'Claim', exact: true }).click();
  const context = agent.getByRole('complementary', { name: 'Customer context' });
  await context.getByText(buyer.name, { exact: true }).waitFor();
  return { customer, agent, context, buyer, staff, product, errors };
}

test('support agent uses the real desk for replies, downloads, live cart context, selection and closure', async t => {
  const { customer, agent, context, product, errors } = await openDesk(t);
  await agent.getByRole('button', { name: 'Back to queue', exact: true }).click();
  await agent.getByRole('button', { name: /^Conversation #/ }).click();
  await context.getByRole('heading', { name: 'Customer', exact: true }).waitFor();
  await customer.getByLabel('Message to support', { exact: true }).fill('Desk customer hello');
  await customer.getByRole('button', { name: 'Send message', exact: true }).click();
  await agent.getByText('Desk customer hello', { exact: true }).waitFor();
  await agent.getByLabel('Message to support', { exact: true }).fill('Desk agent reply');
  await agent.getByRole('button', { name: 'Send message', exact: true }).click();
  await customer.getByText('Desk agent reply', { exact: true }).waitFor();

  await customer.getByLabel('Select support attachment').setInputFiles({
    name: media.pdf.name, mimeType: media.pdf.contentType, buffer: media.pdf.bytes,
  });
  await customer.getByRole('button', { name: 'Send message', exact: true }).click();
  const downloadEvent = agent.waitForEvent('download', { timeout: 10000 });
  await agent.getByRole('button', { name: /^Download attachment-/ }).click();
  const download = await downloadEvent;
  assert.deepEqual(await readFile(await download.path()), media.pdf.bytes);

  await customer.getByRole('button', { name: 'Minimize support', exact: true }).click();
  await customer.locator('.product-card').filter({ hasText: product.name })
    .getByRole('button', { name: 'Add to cart', exact: true }).click();
  await customer.getByRole('link', { name: 'Cart with 1 items', exact: true }).waitFor();
  await context.getByText(new RegExp(product.name)).waitFor();
  await agent.getByRole('button', { name: /^Conversation #/ }).click();
  assert.equal(await agent.getByText('Desk customer hello', { exact: true }).count(), 1);
  assert.equal(await context.getByText(new RegExp(product.name)).count(), 1);
  await agent.getByRole('button', { name: 'Refresh context', exact: true }).click();
  await context.getByText(new RegExp(product.name)).waitFor();
  await agent.getByRole('button', { name: 'Close conversation', exact: true }).click();
  await agent.getByText('Status: closed', { exact: true }).waitFor();
  assert.equal(await agent.getByRole('button', { name: 'Send message', exact: true }).isDisabled(), true);
  assert.deepEqual(errors, []);
});

test('revoking a real agent role removes private context and transcript from the live desk', async t => {
  const { customer, agent, context, buyer, staff, errors } = await openDesk(t);
  await customer.getByLabel('Message to support', { exact: true }).fill('Private revocation message');
  await customer.getByRole('button', { name: 'Send message', exact: true }).click();
  await agent.getByText('Private revocation message', { exact: true }).waitFor();
  await db.user.update({ where: { id: staff.id }, data: { role: 'CUSTOMER' } });
  await agent.getByText('Support access ended. Sign in again.', { exact: true }).first().waitFor();
  assert.equal(await context.count(), 0);
  assert.equal(await agent.getByText(buyer.name, { exact: true }).count(), 0);
  assert.equal(await agent.getByText('Private revocation message', { exact: true }).count(), 0);
  const send = agent.getByRole('button', { name: 'Send message', exact: true });
  assert.ok(await send.count() === 0 || await send.isDisabled());
  assert.deepEqual(errors, []);
});
