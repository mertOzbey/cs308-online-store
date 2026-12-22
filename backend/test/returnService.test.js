import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { parseReturn, remainingQty, returnEligible, RETURN_WINDOW_MS } from '../src/returnService.js';

test('return window includes the exact end of 30 days and only delivered orders', () => {
  const order = { status: 'delivered', purchasedAt: new Date('2026-11-01T00:00:00Z') };
  const end = order.purchasedAt.getTime() + RETURN_WINDOW_MS;
  assert.equal(returnEligible(order, new Date(end)), true);
  assert.equal(returnEligible(order, new Date(end + 1)), false);
  assert.equal(returnEligible({ ...order, status: 'cancelled' }, new Date(end)), false);
  assert.equal(returnEligible(order, new Date(order.purchasedAt.getTime() - 1)), false);
});
test('only rejected requests release quantity, including refunded as reserved', () => {
  const item = { productId: 1, quantity: 10 };
  assert.equal(remainingQty(item, ['pending','approved','received','refunded','rejected'].map(status => ({ productId: 1, status, qty: 2 })).concat({ productId: 2, qty: 9, status: 'pending' })), 2);
});
test('validates integer quantity, item and UUID without accepting price or owner fields', () => {
  const key = randomUUID();
  assert.deepEqual(parseReturn({ productId: 1, qty: 2, idempotencyKey: key, customerId: 99, price: 0 }), { productId: 1, qty: 2, idempotencyKey: key });
  for (const qty of [0, -1, 0.5, '1', 2147483648]) assert.throws(() => parseReturn({ productId: 1, qty, idempotencyKey: key }), { status: 400 });
});
