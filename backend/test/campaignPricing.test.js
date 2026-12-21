import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discountedCents, formatPrice, formatRate, parsePrice, parseRate } from '../src/campaignPricing.js';

function discount(base, rate) {
  return formatPrice(discountedCents(parsePrice(base), parseRate(rate)));
}

test('prices are positive Decimal(12,2) strings converted without floating point', () => {
  assert.equal(parsePrice('100'), 10000n);
  assert.equal(parsePrice('0.5'), 50n);
  assert.equal(parsePrice('9999999999.99'), 999999999999n);
  assert.equal(parsePrice({ toFixed: () => '12.30' }), 1230n);
  for (const value of ['0', '0.00', '-1', '1.234', '10000000000', '1e3', ' 1', '', 12, null, undefined]) {
    assert.equal(parsePrice(value), null, String(value));
  }
  assert.equal(formatPrice(5n), '0.05');
  assert.equal(formatPrice(999999999999n), '9999999999.99');
});

test('rates run from 1 to 99.99 percent and reject 0, 100 and malformed input', () => {
  assert.equal(parseRate('1'), 100n);
  assert.equal(parseRate('25'), 2500n);
  assert.equal(parseRate('12.5'), 1250n);
  assert.equal(parseRate('99.99'), 9999n);
  for (const value of ['0', '0.99', '100', '100.00', '99.999', '-5', '1e1', '', 25, null]) {
    assert.equal(parseRate(value), null, String(value));
  }
  assert.equal(formatRate(1250n), '12.50');
});

test('discounted prices round half-up to the kuruş', () => {
  assert.equal(discount('100.00', '25'), '75.00');
  assert.equal(discount('19.99', '33.33'), '13.33');
  assert.equal(discount('0.03', '50'), '0.02');
  assert.equal(discount('0.05', '10'), '0.05');
  assert.equal(discount('10.01', '50'), '5.01');
  assert.equal(discount('0.01', '99.99'), '0.00');
  assert.equal(discount('9999999999.99', '1'), '9899999999.99');
  assert.equal(discount('9999999999.99', '99.99'), '1000000.00');
});
