import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minorUnits, moneyString, refundAmount } from '../src/refundMoney.js';

test('refunds use exact minor units, including the maximum purchased quantity', () => {
  assert.equal(moneyString(refundAmount('75.00', 2)), '150.00');
  assert.equal(moneyString(refundAmount('0.01', 3)), '0.03');
  assert.equal(refundAmount('9999999999.99', 2_147_483_647), 999999999999n * 2147483647n);
  assert.equal(minorUnits('0001.01'), 101n);
});

test('refund arithmetic rejects nonpositive or malformed money and quantities', () => {
  for (const price of ['0.00', '-1.00', 'NaN', '1.001', '1e2', '10000000000000000000000.00']) {
    assert.throws(() => refundAmount(price, 1), TypeError);
  }
  for (const qty of [0, -1, 1.5, '1', 2_147_483_648]) assert.throws(() => refundAmount('1.00', qty), TypeError);
});
