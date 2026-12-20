import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelOrder, CancellationError } from '../src/cancellationService.js';

test('invalid IDs cannot broaden the ownership filter or start a transaction', async () => {
  const db = { $transaction: () => assert.fail('invalid input reached the database') };
  for (const value of [undefined, null, false, '1', 0, -1, 1.5, NaN, Infinity, 2_147_483_648]) {
    for (const field of ['orderId', 'customerId']) {
      await assert.rejects(cancelOrder(db, { customerId: 1, orderId: 1, [field]: value }),
        error => error instanceof CancellationError && error.code === 'INVALID_CANCELLATION');
    }
  }
});
