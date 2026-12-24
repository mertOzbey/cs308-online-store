import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localDateKey, localDaysOf, parseLocalDateRange } from '../src/localDateRange.js';
import { ReportIntegrityError, calculateSalesReport, formatKurus, toKurus, unitCostKurus } from '../src/salesReport.js';

const range = (from, to) => parseLocalDateRange({ from, to });
const line = (productId, unitPrice, quantity) => ({ productId, quantity, unitPrice,
  lineTotal: formatKurus(toKurus(unitPrice) * BigInt(quantity)) });
const order = (id, purchasedAt, items, extra = {}) => ({ id, purchasedAt: new Date(purchasedAt), currency: 'TRY',
  total: formatKurus(items.reduce((sum, item) => sum + toKurus(item.lineTotal), 0n)), items, ...extra });
const voidOf = (id, placed, confirmedAt, extra = {}) => ({ id, kind: 'CANCEL_VOID', orderId: placed.id,
  returnRequestId: null, amount: placed.total, currency: 'TRY', confirmedAt: new Date(confirmedAt),
  order: { id: placed.id, status: 'cancelled', total: placed.total, currency: 'TRY', items: placed.items }, ...extra });
const refundOf = (id, placed, productId, qty, confirmedAt, extra = {}) => {
  const unit = placed.items.find(item => item.productId === productId).unitPrice;
  return { id, kind: 'RETURN_REFUND', orderId: placed.id, returnRequestId: 500 + id,
    amount: formatKurus(toKurus(unit) * BigInt(qty)), currency: 'TRY', confirmedAt: new Date(confirmedAt),
    order: { id: placed.id, status: 'delivered', total: placed.total, currency: 'TRY', items: placed.items },
    returnRequest: { id: 500 + id, orderId: placed.id, productId, qty, status: 'refunded' }, ...extra };
};
const day = (report, date) => report.days.find(entry => entry.date === date);

test('money is exact kuruş and cost is 50% of the unit price rounded half-up per unit', () => {
  assert.equal(toKurus('0.01'), 1n);
  assert.equal(toKurus('-12.30'), -1230n);
  assert.equal(formatKurus(-1230n), '-12.30');
  assert.equal(formatKurus(5n), '0.05');
  assert.equal(formatKurus(0n), '0.00');
  assert.equal(unitCostKurus(7500n), 3750n); // 75.00 -> 37.50
  assert.equal(unitCostKurus(1299n), 650n); // 12.99 -> 6.495 -> 6.50
  assert.equal(unitCostKurus(1n), 1n); // 0.005 -> 0.01
  assert.equal(unitCostKurus(0n), 0n);
  // A sum far beyond Number precision stays exact.
  assert.equal(formatKurus(toKurus('9999999999999999999999.99') + 1n), '10000000000000000000000.00');
  assert.throws(() => toKurus('12.3'));
  assert.throws(() => toKurus(12.3));
});

test('day keys and every day of the period follow the Istanbul calendar', () => {
  assert.equal(localDateKey(new Date('2026-12-01T20:59:59.999Z')), '2026-12-01');
  assert.equal(localDateKey(new Date('2026-12-01T21:00:00.000Z')), '2026-12-02');
  assert.deepEqual(localDaysOf(range('2028-02-28', '2028-03-01')), ['2028-02-28', '2028-02-29', '2028-03-01']);
});

test('orders count on their Istanbul purchase day with the discounted purchase price', () => {
  // 21:30 UTC on 1 December is 2 December in Istanbul. Paid 75.00 (a 25% campaign on 100.00).
  const discounted = order(1, '2026-12-01T21:30:00Z', [line(5, '75.00', 2), line(6, '12.99', 3)]);
  const report = calculateSalesReport(range('2026-12-01', '2026-12-03'), { orders: [discounted], settlements: [] });
  assert.deepEqual(report.days.map(entry => entry.date), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(day(report, '2026-12-01').grossRevenue, '0.00');
  assert.deepEqual(day(report, '2026-12-02'), {
    date: '2026-12-02', grossRevenue: '188.97', voidedRevenue: '0.00', refundedRevenue: '0.00', netRevenue: '188.97',
    // 2 x 37.50 + 3 x 6.50 = 94.50, not 50% of 188.97.
    soldCost: '94.50', reversedCost: '0.00', netCost: '94.50', profit: '94.47',
    counts: { orders: 1, voids: 0, refunds: 0 },
  });
  const { date, ...onlyDay } = day(report, '2026-12-02');
  assert.deepEqual(report.totals, onlyDay);
  assert.equal(report.totals.profit, '94.47');
  assert.equal(report.currency, 'TRY');
  assert.equal(report.timeZone, 'Europe/Istanbul');
  assert.deepEqual(report.cost, { rate: '0.50', basis: 'purchase-time unit price', rounding: 'half-up to 0.01 TRY per unit' });
});

test('a cancellation on a later day reverses revenue and cost there without double counting', () => {
  const placed = order(2, '2026-12-01T08:00:00Z', [line(5, '100.00', 1)]);
  const report = calculateSalesReport(range('2026-12-01', '2026-12-02'), {
    orders: [placed], settlements: [voidOf(1, placed, '2026-12-02T09:00:00Z')],
  });
  assert.deepEqual([day(report, '2026-12-01').netRevenue, day(report, '2026-12-01').profit], ['100.00', '50.00']);
  const second = day(report, '2026-12-02');
  assert.deepEqual([second.grossRevenue, second.voidedRevenue, second.netRevenue, second.reversedCost, second.netCost,
    second.profit], ['0.00', '100.00', '-100.00', '50.00', '-50.00', '-50.00']);
  assert.deepEqual([report.totals.netRevenue, report.totals.netCost, report.totals.profit], ['0.00', '0.00', '0.00']);
  assert.deepEqual(report.totals.counts, { orders: 1, voids: 1, refunds: 0 });

  // A void inside the period for an order bought before it only reduces this period.
  const only = calculateSalesReport(range('2026-12-02', '2026-12-02'), {
    orders: [], settlements: [voidOf(1, placed, '2026-12-02T09:00:00Z')],
  });
  assert.deepEqual([only.totals.grossRevenue, only.totals.netRevenue, only.totals.profit], ['0.00', '-100.00', '-50.00']);
});

test('a partial refund reverses the paid unit price and its original cost for the refunded quantity', () => {
  const placed = order(3, '2026-12-05T10:00:00Z', [line(5, '75.00', 2)]);
  const report = calculateSalesReport(range('2026-12-05', '2026-12-09'), {
    orders: [placed], settlements: [refundOf(1, placed, 5, 1, '2026-12-08T10:00:00Z')],
  });
  const refunded = day(report, '2026-12-08');
  assert.deepEqual([refunded.refundedRevenue, refunded.netRevenue, refunded.reversedCost, refunded.profit],
    ['75.00', '-75.00', '37.50', '-37.50']);
  assert.deepEqual([report.totals.grossRevenue, report.totals.refundedRevenue, report.totals.netRevenue,
    report.totals.soldCost, report.totals.netCost, report.totals.profit], ['150.00', '75.00', '75.00', '75.00', '37.50', '37.50']);
  for (const date of ['2026-12-06', '2026-12-07', '2026-12-09']) {
    const empty = day(report, date);
    assert.ok(Object.entries(empty).every(([key, value]) => key === 'date' || key === 'counts' || value === '0.00'));
  }
});

test('an empty period returns zero for every day', () => {
  const report = calculateSalesReport(range('2026-12-30', '2027-01-02'), { orders: [], settlements: [] });
  assert.equal(report.days.length, 4);
  assert.equal(report.totals.profit, '0.00');
  assert.deepEqual(report.totals.counts, { orders: 0, voids: 0, refunds: 0 });
});

test('inconsistent ledger or purchase records stop the report instead of guessing', () => {
  const placed = order(4, '2026-12-05T10:00:00Z', [line(5, '75.00', 2)]);
  const cancelled = order(5, '2026-12-05T10:00:00Z', [line(5, '100.00', 1)]);
  const cases = [
    ['VOID_MISMATCH', { settlements: [voidOf(1, cancelled, '2026-12-05T11:00:00Z', { amount: '99.00' })] }],
    ['VOID_MISMATCH', { settlements: [voidOf(1, cancelled, '2026-12-05T11:00:00Z',
      { order: { ...voidOf(1, cancelled, '2026-12-05T11:00:00Z').order, status: 'processing' } })] }],
    ['DUPLICATE_VOID', { settlements: [voidOf(1, cancelled, '2026-12-05T11:00:00Z'), voidOf(2, cancelled, '2026-12-05T12:00:00Z')] }],
    ['REFUND_MISMATCH', { settlements: [refundOf(1, placed, 5, 1, '2026-12-05T12:00:00Z', { amount: '100.00' })] }],
    ['REFUND_MISMATCH', { settlements: [refundOf(1, placed, 5, 1, '2026-12-05T12:00:00Z',
      { returnRequest: { id: 501, orderId: 999, productId: 5, qty: 1, status: 'refunded' } })] }],
    ['REFUND_MISMATCH', { settlements: [refundOf(1, placed, 5, 1, '2026-12-05T12:00:00Z', { returnRequest: null })] }],
    ['REFUND_MISMATCH', { settlements: [refundOf(1, placed, 5, 3, '2026-12-05T12:00:00Z')] }],
    ['REFUND_MISMATCH', { settlements: [refundOf(1, placed, 5, 1, '2026-12-05T12:00:00Z',
      { returnRequest: { id: 501, orderId: placed.id, productId: 5, qty: 1, status: 'received' } })] }],
    ['UNSUPPORTED_CURRENCY', { orders: [{ ...placed, currency: 'EUR' }] }],
    ['ORDER_TOTAL_MISMATCH', { orders: [{ ...placed, total: '149.00' }] }],
    ['LINE_TOTAL_MISMATCH', { orders: [{ ...placed, items: [{ ...placed.items[0], lineTotal: '140.00' }] }] }],
    ['INVALID_MONEY', { orders: [{ ...placed, total: 'NaN' }] }],
    ['OUTSIDE_PERIOD', { orders: [order(6, '2026-12-04T20:59:59.999Z', [line(5, '1.00', 1)])] }],
  ];
  for (const [reason, rows] of cases) {
    assert.throws(() => calculateSalesReport(range('2026-12-05', '2026-12-05'), { orders: [], settlements: [], ...rows }),
      (error) => error instanceof ReportIntegrityError && error.code === 'REPORT_INCONSISTENT' &&
        error.problems[0].reason === reason, reason);
  }
});
