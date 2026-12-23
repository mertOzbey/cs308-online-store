import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { cancelOrder } from '../src/cancellationService.js';
import { createDatabaseClient } from '../src/db.js';
import { updateDeliveryStatus } from '../src/deliveryService.js';
import { loadInvoiceData } from '../src/invoiceData.js';
import { createMockBankAdapter } from '../src/mockBankAdapter.js';
import { createMockPaymentService } from '../src/mockPaymentService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase();

function customer() {
  return db.user.create({ data: {
    name: 'Buyer', email: randomUUID() + '@example.test', taxId: 'fixture',
    passwordHash: 'fixture', homeAddress: 'Demo street',
  } });
}

async function purchase({ price = '2.14', quantity = 2 } = {}) {
  const { id: customerId } = await customer();
  const category = await db.category.create({ data: { name: randomUUID() } });
  function product(name, price, stockQuantity, salesCount) {
    return db.product.create({ data: {
      name, price, stockQuantity, salesCount, categoryId: category.id, serialNumber: randomUUID(),
      model: 'Demo', description: name, warrantyStatus: 'Standard', distributorInformation: 'Demo',
    } });
  }
  const first = await product('Lamp', '12.35', 4, 3);
  const last = await product('Book', price, quantity, 0);
  const payments = createMockPaymentService({ prisma: db, bank: createMockBankAdapter() });
  const idempotencyKey = randomUUID();
  const approval = await payments.authorize(customerId, {
    idempotencyKey, paymentToken: 'mock_approve',
    items: [{ productId: first.id, quantity: 2 }, { productId: last.id, quantity }],
  });
  const order = await confirmApprovedOrder(db, { customerId, idempotencyKey, ...approval });
  return { input: { customerId, orderId: order.id }, first, last };
}

async function state({ orderId }) {
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId }, include: { items: { orderBy: { productId: 'asc' } }, invoiceEmail: true },
  });
  const products = await db.product.findMany({
    where: { orderItems: { some: { orderId } } }, orderBy: { id: 'asc' },
  });
  const ledger = await db.mockSettlement.findMany({ where: { orderId } });
  return { order, products, ledger };
}

function counters(products) {
  return products.map(p => [p.stockQuantity, p.salesCount]);
}

test('void uses the original TRY total, preserves the invoice and restores even a removed item', async () => {
  const { input, last } = await purchase();
  const { orderId } = input;
  const invoice = await loadInvoiceData(db, input);
  await db.invoiceEmailDelivery.create({ data: { orderId, messageId: randomUUID() } });
  await db.product.update({ where: { id: last.id }, data: {
    name: 'Revised', price: '99.99', listingState: 'removed',
  } });
  const before = await state(input);
  assert.deepEqual(counters(before.products), [[2, 5], [0, 2]]);

  const result = await cancelOrder(db, { ...input, amount: '0.01', items: [] });
  const { order, products, ledger } = await state(input);
  assert.equal(ledger.length, 1);
  const [entry] = ledger;
  assert.equal(entry.returnRequestId, null);
  assert.match(entry.mockReference, /^mock-void-/);
  assert.deepEqual(order.cancelledAt, entry.confirmedAt);
  assert.deepEqual(result, {
    orderId, status: 'cancelled', cancelledAt: order.cancelledAt.toISOString(),
    settlement: {
      kind: 'CANCEL_VOID', operationKey: 'cancel:' + orderId, currency: 'TRY', amount: '28.98',
      mockReference: entry.mockReference, confirmedAt: entry.confirmedAt.toISOString(),
    },
  });
  assert.deepEqual(order, { ...before.order, status: 'cancelled',
    cancelledAt: order.cancelledAt, updatedAt: order.updatedAt });
  assert.deepEqual(await loadInvoiceData(db, input), invoice);
  assert.deepEqual(counters(products), [[4, 3], [2, 0]]);
  assert.equal(products[1].listingState, 'removed');
  assert.equal(products[1].price.toFixed(2), '99.99');
  await assert.rejects(updateDeliveryStatus(db, orderId, { status: 'in-transit' }),
    { code: 'INVALID_STATUS_TRANSITION' });
});

test('exact money and integer limits survive checkout and cancellation', async () => {
  const quantity = 2_147_483_647;
  const { input } = await purchase({ price: '9999999999.99', quantity });
  const cents = 2470n + 999999999999n * BigInt(quantity);
  const amount = String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
  const receipt = await cancelOrder(db, input);
  const { products, ledger } = await state(input);
  assert.equal(receipt.settlement.amount, amount);
  assert.equal(ledger[0].amount.toFixed(2), amount);
  assert.deepEqual(counters(products), [[4, 3], [quantity, 0]]);
});

test('a stranger, unknown order or non-customer owner cannot claim the order', async () => {
  const { input } = await purchase();
  const before = await state(input);
  const stranger = await customer();
  await assert.rejects(cancelOrder(db, { ...input, customerId: stranger.id }), { code: 'ORDER_NOT_FOUND' });
  await assert.rejects(cancelOrder(db, { ...input, orderId: 2_147_483_647 }), { code: 'ORDER_NOT_FOUND' });
  await db.user.update({ where: { id: input.customerId }, data: { role: 'PRODUCT_MANAGER' } });
  await assert.rejects(cancelOrder(db, input), { code: 'ORDER_NOT_FOUND' });
  assert.deepEqual(await state(input), before);
});

test('in-transit and delivered orders reject cancellation without side effects', async () => {
  const { input } = await purchase();
  for (const status of ['in-transit', 'delivered']) {
    await updateDeliveryStatus(db, input.orderId, { status });
    const before = await state(input);
    await assert.rejects(cancelOrder(db, input), { code: 'ORDER_NOT_CANCELLABLE' });
    assert.deepEqual(await state(input), before);
  }
});

for (const [failure, data] of [
  ['sales underflow', { salesCount: 1 }],
  ['stock overflow', { stockQuantity: 2_147_483_646 }],
]) {
  test(failure + ' on the second item rolls back the first item and transition', async () => {
    const { input, last } = await purchase();
    await db.product.update({ where: { id: last.id }, data });
    const before = await state(input);
    await assert.rejects(cancelOrder(db, input), { code: 'INVENTORY_CONFLICT' });
    assert.deepEqual(await state(input), before);
  });
}

test('a conflicting ledger insert rolls back all inventory and audit changes', async () => {
  const { input } = await purchase();
  const { orderId } = input;
  await db.mockSettlement.create({ data: {
    orderId, kind: 'CANCEL_VOID', operationKey: 'cancel:' + orderId,
    amount: '1.00', mockReference: randomUUID(),
  } });
  const before = await state(input);
  await assert.rejects(cancelOrder(db, input), { code: 'P2002' });
  assert.deepEqual(await state(input), before);
});

test('concurrent duplicates and a new client replay one durable receipt only for the owner', async () => {
  const { input } = await purchase();
  const results = await Promise.all(Array.from({ length: 6 }, () => cancelOrder(db, input)));
  for (const receipt of results) assert.deepEqual(receipt, results[0]);
  const saved = await state(input);
  assert.equal(saved.ledger.length, 1);
  assert.deepEqual(counters(saved.products), [[4, 3], [2, 0]]);
  const other = await customer();
  const fresh = createDatabaseClient(url);
  try {
    await assert.rejects(cancelOrder(fresh, { ...input, customerId: other.id }), { code: 'ORDER_NOT_FOUND' });
    assert.deepEqual(await cancelOrder(fresh, input), results[0]);
  } finally {
    await fresh.$disconnect();
  }
  assert.deepEqual(await state(input), saved);
});

test('dispatch and cancellation racing for processing have exactly one winner', async () => {
  const { input } = await purchase();
  const [cancel, ship] = await Promise.allSettled([
    cancelOrder(db, input),
    updateDeliveryStatus(db, input.orderId, { status: 'in-transit' }),
  ]);
  const { order, ledger, products } = await state(input);
  if (cancel.status === 'fulfilled') {
    assert.equal(ship.reason?.code, 'INVALID_STATUS_TRANSITION');
    assert.equal(order.status, 'cancelled');
    assert.equal(ledger.length, 1);
    assert.deepEqual(counters(products), [[4, 3], [2, 0]]);
  } else {
    assert.equal(cancel.reason.code, 'ORDER_NOT_CANCELLABLE');
    assert.equal(ship.status, 'fulfilled');
    assert.equal(order.status, 'in_transit');
    assert.equal(order.cancelledAt, null);
    assert.equal(ledger.length, 0);
    assert.deepEqual(counters(products), [[2, 5], [0, 2]]);
  }
});

test('a missing or inconsistent void never causes a second restock or a fabricated receipt', async () => {
  const { input } = await purchase();
  const { orderId } = input;
  const cancelledAt = new Date();
  await db.order.update({ where: { id: orderId }, data: { status: 'cancelled', cancelledAt } });
  const incomplete = await state(input);
  await assert.rejects(cancelOrder(db, input), { code: 'CANCELLATION_INCONSISTENT' });
  assert.deepEqual(await state(input), incomplete);
  await db.mockSettlement.create({ data: {
    orderId, kind: 'CANCEL_VOID', operationKey: 'cancel:' + orderId,
    amount: '0.01', mockReference: randomUUID(), confirmedAt: cancelledAt,
  } });
  const inconsistent = await state(input);
  await assert.rejects(cancelOrder(db, input), { code: 'CANCELLATION_INCONSISTENT' });
  assert.deepEqual(await state(input), inconsistent);
});

test('database enforces audit pairing, canonical operations, amount, currency and unique references', async () => {
  const { input: { orderId, customerId }, last } = await purchase();
  for (const data of [{ status: 'cancelled' }, { cancelledAt: new Date() }]) {
    await assert.rejects(db.order.update({ where: { id: orderId }, data }), /Order_cancellation_check/);
  }

  // Refunds now require real linked return identities, even in ledger fixtures.
  await db.order.update({ where: { id: orderId }, data: { status: 'delivered' } });
  const makeReturn = () => db.returnRequest.create({ data: { orderId, customerId, productId: last.id, qty: 1, idempotencyKey: randomUUID() } });
  const firstReturn = await makeReturn();
  const secondReturn = await makeReturn();
  const refund = {
    orderId, kind: 'RETURN_REFUND', operationKey: 'return:' + firstReturn.id, returnRequestId: firstReturn.id,
    amount: '1.25', mockReference: randomUUID(),
  };
  for (const patch of [{ returnRequestId: null }, { operationKey: 'return:' + secondReturn.id },
    { kind: 'CANCEL_VOID', operationKey: 'cancel:' + orderId },
    { amount: '-1.00' }, { amount: '0.00' }, { currency: 'EUR' }, { mockReference: ' ' }]) {
    await assert.rejects(db.mockSettlement.create({ data: { ...refund, ...patch } }), /MockSettlement_.*_check/);
  }
  await db.mockSettlement.create({ data: refund });
  const next = { ...refund, operationKey: 'return:' + secondReturn.id, returnRequestId: secondReturn.id };
  await assert.rejects(db.mockSettlement.create({ data: next }), { code: 'P2002' });
  await db.mockSettlement.create({ data: { ...next, mockReference: randomUUID() } });
  await assert.rejects(db.mockSettlement.create({ data: { ...refund, mockReference: randomUUID() } }),
    { code: 'P2002' });
  assert.equal(await db.mockSettlement.count({ where: { orderId } }), 2);
});
