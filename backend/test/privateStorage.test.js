import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createDatabaseClient, maintenanceClient, verifyPrivateStore } from '../src/db.js';
import { migratePrivateFields } from '../src/privateMigration.js';
import { fieldKeys } from '../src/privateFields.js';
import { supportProfile } from '../src/supportProfile.js';

const { db, url } = useTestDatabase();
const profile = { name: 'Synthetic Buyer', taxId: 'SYNTHETIC_TAX', homeAddress: 'Synthetic Avenue',
  email: 'synthetic@example.test', passwordHash: 'already-hashed-test-fixture' };

test('offline conversion is repeatable and a fresh client reads authenticated snapshots', async t => {
  const raw = maintenanceClient(url);
  const fresh = createDatabaseClient(url);
  t.after(async () => { await raw.$disconnect(); await fresh.$disconnect(); });
  const buyer = await raw.user.create({ data: profile });
  const order = await raw.order.create({ data: { customerId: buyer.id, customerName: buyer.name,
    customerEmail: buyer.email, deliveryAddress: buyer.homeAddress, total: '20.00',
    invoiceNumber: 'INV-' + randomUUID(), idempotencyKey: randomUUID() } });
  const notice = { kind: 'REFUND', recipient: buyer.email, payload: { note: 'Synthetic message' },
    dedupeKey: randomUUID(), messageId: randomUUID() };
  await raw.notificationOutbox.create({ data: notice });
  const conversation = await raw.supportConversation.create({ data: {
    ownerType: 'CUSTOMER', customerId: buyer.id, clientConversationId: randomUUID(),
  } });
  const supportText = 'Synthetic support message';
  const message = await raw.supportMessage.create({ data: {
    conversationId: conversation.id, sequence: 1, sender: 'owner', clientMessageId: randomUUID(), body: supportText,
  } });
  const content = Buffer.from('Synthetic private attachment').toString('base64');
  const items = [{ productId: 42, quantity: 7 }];
  await raw.supportAttachment.create({ data: {
    messageId: message.id, uploader: 'account:' + buyer.id, contentType: 'application/pdf',
    size: 28, fingerprint: 'a'.repeat(64), content,
  } });
  const cart = await raw.supportCart.create({ data: { conversationId: conversation.id, items } });
  assert.equal((await migratePrivateFields(raw)).User.pending, 1);
  assert.equal((await raw.user.findFirst()).name, buyer.name);
  await assert.rejects(migratePrivateFields(raw, '--verify'));
  await assert.rejects(verifyPrivateStore(url), /not ready/);
  const report = await migratePrivateFields(raw, '--apply');
  for (const result of Object.values(report)) assert.equal(result.written, 1);
  for (const result of Object.values(await migratePrivateFields(raw, '--apply'))) assert.equal(result.written, 0);
  await migratePrivateFields(raw, '--verify');
  await verifyPrivateStore(url);
  const stored = JSON.stringify(await Promise.all([raw.user.findMany(), raw.order.findMany(),
    raw.notificationOutbox.findMany(), raw.supportMessage.findMany(),
    raw.supportAttachment.findMany(), raw.supportCart.findMany()]));
  for (const secret of [buyer.name, buyer.email, buyer.homeAddress, buyer.taxId, notice.payload.note, supportText, content, 'productId']) {
    assert.ok(!stored.includes(secret));
  }
  assert.deepEqual(await supportProfile(db, buyer.id), { id: buyer.id, name: buyer.name });
  assert.equal((await fresh.user.findUnique({ where: { email: buyer.email } })).name, buyer.name);
  assert.equal((await fresh.order.findUnique({ where: { id: order.id } })).customerEmail, buyer.email);
  assert.deepEqual((await fresh.notificationOutbox.findFirst()).payload, notice.payload);
  const next = fieldKeys({ ...process.env, FIELD_KEYS: 'v2:' + randomBytes(32).toString('hex') + ',' + process.env.FIELD_KEYS });
  await assert.rejects(db.user.update({ where: { id: buyer.id }, data: {
    orders: { updateMany: { where: {}, data: { customerName: 'Unprotected' } } },
  } }), /own model/);
  await migratePrivateFields(raw, '--apply', next);
  await migratePrivateFields(raw, '--verify', next);
  const rotated = createDatabaseClient(url, next);
  t.after(() => rotated.$disconnect());
  const thread = await rotated.supportConversation.findUniqueOrThrow({
    where: { id: conversation.id }, include: { cart: true, messages: { include: { attachment: true } } },
  });
  assert.deepEqual(thread.cart.items, items);
  assert.deepEqual(thread.cart.updatedAt, cart.updatedAt);
  assert.equal(thread.messages[0].attachment.content, content);
  await assert.rejects(fresh.supportAttachment.findFirst(), /authenticated/);
  await assert.rejects(fresh.user.findFirst(), /authenticated/);
});
