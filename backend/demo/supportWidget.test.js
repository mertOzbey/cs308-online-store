import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { hashPassword } from '../src/passwords.js';
import { media } from '../test/fixtures/supportMedia.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('owner support widget persists across routes, reconnects, isolates identities and syncs the cart', async t => {
  const { buyer, rival, lamp } = await seedDemo(db);
  const support = await db.user.create({ data: {
    name: 'Widget representative', email: 'widget-agent@example.test', role: 'SUPPORT_AGENT',
    passwordHash: await hashPassword(password), taxId: 'Demo', homeAddress: 'Demo Street',
  } });
  const { browser, origin, inbox } = await startDemo(t, db);
  const guestContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const guest = await guestContext.newPage();
  const agent = await browser.newPage();
  const second = await browser.newPage();
  async function api(page, path, method = 'GET', body) {
    return page.evaluate(async ({ path, method, body }) => {
      const response = await fetch('/api/' + path, {
        method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      return { status: response.status, data: await response.json() };
    }, { path, method, body });
  }
  async function loginApi(page, user) {
    await page.goto(origin + '/about');
    assert.equal((await api(page, 'auth/login', 'POST', { email: user.email, password })).status, 200);
    await page.reload();
  }
  async function ownerConversation(page) {
    const result = await api(page, 'support/conversations');
    assert.equal(result.status, 200);
    return result.data.conversations.filter(item => item.status !== 'closed').at(-1);
  }
  async function openWidget(page) {
    await page.getByRole('button', { name: /^Live support/ }).click();
    await page.getByText(/Waiting for a support representative|representative has joined/).waitFor();
  }
  async function waitEnabled(page, name) {
    await page.waitForFunction(name => [...document.querySelectorAll('button')].some(button =>
      button.textContent.trim() === name && !button.disabled), name);
  }

  await loginApi(agent, support);
  await agent.getByText(support.name).waitFor();
  assert.equal(await agent.getByRole('button', { name: 'Live support' }).count(), 0);
  await guest.goto(origin + '/products');
  await openWidget(guest);
  assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await guest.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Minimize support');
  await guest.keyboard.press('Escape');
  assert.equal(await guest.evaluate(() => document.activeElement.textContent.trim()), 'Live support');
  await openWidget(guest);
  const guestChat = await ownerConversation(guest);
  assert.equal((await api(agent, 'support/conversations/' + guestChat.id + '/claim', 'POST', {})).status, 200);
  await guest.getByText('A support representative has joined.').waitFor();
  await guest.getByRole('textbox', { name: 'Message to support' }).fill('Guest private <b>plain text</b>');
  await waitEnabled(guest, 'Send message');
  await guest.getByRole('button', { name: 'Send message' }).click();
  await guest.getByText('Guest private <b>plain text</b>', { exact: true }).waitFor();
  assert.equal(await guest.getByRole('log').locator('b').count(), 0);

  await guest.setViewportSize({ width: 1440, height: 900 });
  await guest.getByRole('navigation').getByRole('link', { name: /Cart with/ }).click();
  await guest.getByRole('heading', { name: 'Cart', exact: true }).waitFor();
  assert.equal(await guest.getByText('Guest private <b>plain text</b>', { exact: true }).count(), 1);
  assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await guest.getByRole('button', { name: 'Minimize support' }).click();
  await guestContext.setOffline(true);
  assert.equal((await api(agent, 'support/conversations/' + guestChat.id + '/messages', 'POST', {
    clientMessageId: randomUUID(), body: 'Offline representative reply',
  })).status, 200);
  await guestContext.setOffline(false);
  await guest.getByRole('button', { name: /Live support.*1 unread messages/ }).waitFor();
  await openWidget(guest);
  assert.equal(await guest.getByText('Offline representative reply', { exact: true }).count(), 1);

  // File-only upload through the real widget; agent retrieves the identical bytes.
  await guest.getByLabel('Select support attachment').setInputFiles({
    name: media.pdf.name, mimeType: media.pdf.contentType, buffer: media.pdf.bytes,
  });
  await waitEnabled(guest, 'Send message');
  await guest.getByRole('button', { name: 'Send message' }).click();
  await guest.getByRole('button', { name: /^Download attachment-/ }).waitFor();
  const messages = (await api(agent, 'support/conversations/' + guestChat.id + '/messages')).data.messages;
  const attachment = messages.find(item => item.attachment).attachment;
  const bytes = await agent.evaluate(async ({ id, attachmentId }) => {
    const response = await fetch('/api/support/conversations/' + id + '/attachments/' + attachmentId);
    return [...new Uint8Array(await response.arrayBuffer())];
  }, { id: guestChat.id, attachmentId: attachment.id });
  assert.deepEqual(Buffer.from(bytes), media.pdf.bytes);

  // Sign in through the storefront: a new owner identity must not inherit guest chat.
  await guest.getByRole('link', { name: 'Login', exact: true }).click();
  await guest.getByLabel('Email address').fill(buyer.email);
  await guest.getByLabel('Password', { exact: true }).fill(password);
  await guest.getByRole('button', { name: 'Sign in', exact: true }).click();
  await guest.getByRole('button', { name: 'Sign out' }).waitFor();
  assert.equal(await guest.getByText('Guest private <b>plain text</b>', { exact: true }).count(), 0);
  await openWidget(guest);
  const customerChat = await ownerConversation(guest);
  assert.notEqual(customerChat.id, guestChat.id);
  assert.equal((await api(guest, 'support/conversations/' + guestChat.id)).status, 404);
  assert.equal((await api(agent, 'support/conversations/' + customerChat.id + '/claim', 'POST', {})).status, 200);

  // Use the real storefront cart, not a fabricated context payload.
  await guest.getByRole('navigation').getByRole('link', { name: 'Products', exact: true }).click();
  const productCard = guest.locator('.product-card').filter({ hasText: lamp.name });
  await productCard.getByRole('button', { name: 'Add to cart' }).click();
  await guest.getByRole('link', { name: 'Cart with 1 items' }).waitFor();
  await agent.waitForFunction(async ({ id, productId }) => {
    const response = await fetch('/api/support/conversations/' + id + '/context');
    const context = await response.json();
    return context.customer?.cart?.items?.some(item => item.productId === productId && item.quantity === 1);
  }, { id: customerChat.id, productId: lamp.id }, { polling: 500 });
  await guest.getByRole('link', { name: 'Cart with 1 items' }).click();
  await guest.getByRole('button', { name: 'Remove ' + lamp.name }).click();
  await agent.waitForFunction(async id => {
    const response = await fetch('/api/support/conversations/' + id + '/context');
    return (await response.json()).customer?.cart?.items?.length === 0;
  }, customerChat.id, { polling: 500 });

  await loginApi(second, rival);
  await openWidget(second);
  assert.notEqual((await ownerConversation(second)).id, customerChat.id);
  assert.equal((await api(second, 'support/conversations/' + customerChat.id)).status, 404);
  await guest.reload();
  await openWidget(guest);
  assert.equal((await ownerConversation(guest)).id, customerChat.id);
  await waitEnabled(guest, 'End conversation');
  await guest.getByRole('button', { name: 'End conversation' }).click();
  await guest.getByText('Conversation ended.').waitFor();
  assert.equal(inbox.length, 0);
});
