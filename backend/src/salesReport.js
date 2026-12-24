import { localDateKey, localDaysOf } from './localDateRange.js';

// SCRUM-41: revenue and profit/loss for a range of Istanbul days.
//
// Gross revenue: original Order.total of orders purchased in the period.
// Reversals:     confirmed MockSettlement rows (CANCEL_VOID, RETURN_REFUND)
//                counted on their confirmedAt day, so a later cancellation or
//                refund never rewrites an earlier day and nothing is counted twice.
// Cost:          50% of the purchase-time OrderItem.unitPrice, rounded half-up to
//                0.01 TRY per unit, times quantity. Current Product.price is never read.
// All arithmetic is exact: money becomes BigInt kuruş (1/100 TRY) and back.

export const COST_RATE = '0.50';
export const REPORT_CURRENCY = 'TRY';
const MAX_PROBLEMS = 20;
const MONEY_FIELDS = Object.freeze(['grossRevenue', 'voidedRevenue', 'refundedRevenue', 'netRevenue',
  'soldCost', 'reversedCost', 'netCost', 'profit']);

export class ReportIntegrityError extends Error {
  constructor(problems) {
    super('Sales records are inconsistent; the report was not calculated.');
    this.name = 'ReportIntegrityError';
    this.code = 'REPORT_INCONSISTENT';
    this.problems = problems.slice(0, MAX_PROBLEMS);
    this.problemCount = problems.length;
  }
}

class BadMoney extends Error {}

// Exact two-place decimal (Prisma Decimal or string) to BigInt kuruş.
export function toKurus(value) {
  // A Prisma Decimal or a string; a JavaScript number is binary floating point and is refused.
  const text = typeof value === 'string' ? value : typeof value === 'object' ? value?.toFixed?.(2) : undefined;
  const match = typeof text === 'string' ? /^(-?)(\d+)\.(\d{2})$/.exec(text) : null;
  if (!match) throw new BadMoney();
  const kurus = BigInt(match[2] + match[3]);
  return match[1] ? -kurus : kurus;
}

export function formatKurus(kurus) {
  const negative = kurus < 0n;
  const digits = (negative ? -kurus : kurus).toString().padStart(3, '0');
  return (negative ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

// 50% of a non-negative unit price, rounded half-up to whole kuruş: 12.99 -> 6.50.
export function unitCostKurus(unitPriceKurus) {
  if (unitPriceKurus < 0n) throw new BadMoney();
  return (unitPriceKurus + 1n) / 2n;
}

function emptyBucket() {
  return { grossRevenue: 0n, voidedRevenue: 0n, refundedRevenue: 0n, soldCost: 0n, voidedCost: 0n,
    refundedCost: 0n, orders: 0, voids: 0, refunds: 0 };
}

function presentBucket(bucket) {
  const netRevenue = bucket.grossRevenue - bucket.voidedRevenue - bucket.refundedRevenue;
  const reversedCost = bucket.voidedCost + bucket.refundedCost;
  const netCost = bucket.soldCost - reversedCost;
  const values = { grossRevenue: bucket.grossRevenue, voidedRevenue: bucket.voidedRevenue,
    refundedRevenue: bucket.refundedRevenue, netRevenue, soldCost: bucket.soldCost, reversedCost, netCost,
    profit: netRevenue - netCost };
  return {
    ...Object.fromEntries(MONEY_FIELDS.map(field => [field, formatKurus(values[field])])),
    counts: { orders: bucket.orders, voids: bucket.voids, refunds: bucket.refunds },
  };
}

// Validates every line and returns its exact revenue and cost, or records why not.
function readLines(items, where, problems) {
  let revenue = 0n;
  let cost = 0n;
  const byProduct = new Map();
  if (!Array.isArray(items) || items.length === 0) {
    problems.push({ ...where, reason: 'ORDER_HAS_NO_ITEMS' });
    return null;
  }
  for (const item of items) {
    try {
      const unit = toKurus(item.unitPrice);
      const line = toKurus(item.lineTotal);
      if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || unit < 0n || line !== unit * BigInt(item.quantity)) {
        problems.push({ ...where, productId: item.productId, reason: 'LINE_TOTAL_MISMATCH' });
        return null;
      }
      revenue += line;
      cost += unitCostKurus(unit) * BigInt(item.quantity);
      byProduct.set(item.productId, { unit, quantity: item.quantity });
    } catch (error) {
      if (!(error instanceof BadMoney)) throw error;
      problems.push({ ...where, productId: item.productId, reason: 'INVALID_MONEY' });
      return null;
    }
  }
  return { revenue, cost, byProduct };
}

// Pure calculation over rows already read from the database (see loadSalesReportRows).
export function calculateSalesReport(range, { orders, settlements }) {
  const days = localDaysOf(range);
  const buckets = new Map(days.map(day => [day, emptyBucket()]));
  const total = emptyBucket();
  const problems = [];
  const bucketFor = (instant) => buckets.get(localDateKey(instant, range.timeZone));

  for (const order of orders) {
    const where = { orderId: order.id };
    const bucket = bucketFor(order.purchasedAt);
    if (!bucket) { problems.push({ ...where, reason: 'OUTSIDE_PERIOD' }); continue; }
    if (order.currency !== REPORT_CURRENCY) { problems.push({ ...where, reason: 'UNSUPPORTED_CURRENCY' }); continue; }
    const lines = readLines(order.items, where, problems);
    if (!lines) continue;
    let orderTotal;
    try { orderTotal = toKurus(order.total); } catch { problems.push({ ...where, reason: 'INVALID_MONEY' }); continue; }
    if (orderTotal !== lines.revenue) { problems.push({ ...where, reason: 'ORDER_TOTAL_MISMATCH' }); continue; }
    for (const target of [bucket, total]) {
      target.grossRevenue += orderTotal;
      target.soldCost += lines.cost;
      target.orders += 1;
    }
  }

  const voidedOrders = new Set();
  for (const settlement of settlements) {
    const where = { settlementId: settlement.id, orderId: settlement.orderId };
    const bucket = bucketFor(settlement.confirmedAt);
    const order = settlement.order;
    if (!bucket) { problems.push({ ...where, reason: 'OUTSIDE_PERIOD' }); continue; }
    if (settlement.currency !== REPORT_CURRENCY || order?.currency !== REPORT_CURRENCY) {
      problems.push({ ...where, reason: 'UNSUPPORTED_CURRENCY' }); continue;
    }
    let amount;
    try { amount = toKurus(settlement.amount); } catch { problems.push({ ...where, reason: 'INVALID_MONEY' }); continue; }
    if (amount <= 0n) { problems.push({ ...where, reason: 'INVALID_MONEY' }); continue; }
    const lines = readLines(order.items, where, problems);
    if (!lines) continue;

    if (settlement.kind === 'CANCEL_VOID') {
      let orderTotal;
      try { orderTotal = toKurus(order.total); } catch { problems.push({ ...where, reason: 'INVALID_MONEY' }); continue; }
      if (settlement.returnRequestId !== null || order.status !== 'cancelled' || amount !== orderTotal ||
          orderTotal !== lines.revenue) {
        problems.push({ ...where, reason: 'VOID_MISMATCH' }); continue;
      }
      if (voidedOrders.has(order.id)) { problems.push({ ...where, reason: 'DUPLICATE_VOID' }); continue; }
      voidedOrders.add(order.id);
      for (const target of [bucket, total]) {
        target.voidedRevenue += amount;
        target.voidedCost += lines.cost;
        target.voids += 1;
      }
    } else if (settlement.kind === 'RETURN_REFUND') {
      const request = settlement.returnRequest;
      const line = request ? lines.byProduct.get(request.productId) : undefined;
      if (!request || request.id !== settlement.returnRequestId || request.orderId !== settlement.orderId ||
          request.status !== 'refunded' || !line || !Number.isSafeInteger(request.qty) || request.qty < 1 ||
          request.qty > line.quantity || amount !== line.unit * BigInt(request.qty)) {
        problems.push({ ...where, reason: 'REFUND_MISMATCH' }); continue;
      }
      for (const target of [bucket, total]) {
        target.refundedRevenue += amount;
        target.refundedCost += unitCostKurus(line.unit) * BigInt(request.qty);
        target.refunds += 1;
      }
    } else {
      problems.push({ ...where, reason: 'UNKNOWN_SETTLEMENT' });
    }
  }

  if (problems.length) throw new ReportIntegrityError(problems);
  return {
    from: range.from, to: range.to, timeZone: range.timeZone, currency: REPORT_CURRENCY,
    cost: { rate: COST_RATE, basis: 'purchase-time unit price', rounding: 'half-up to 0.01 TRY per unit' },
    totals: presentBucket(total),
    days: days.map(day => ({ date: day, ...presentBucket(buckets.get(day)) })),
  };
}

const lineSelect = Object.freeze({ productId: true, quantity: true, unitPrice: true, lineTotal: true });

// Both reads see one database snapshot, so a refund committing meanwhile is either fully in or out.
export async function loadSalesReportRows(db, range) {
  const period = { gte: range.start, lt: range.end };
  const [orders, settlements] = await db.$transaction([
    db.order.findMany({
      where: { purchasedAt: period },
      select: { id: true, purchasedAt: true, total: true, currency: true, items: { select: lineSelect } },
      orderBy: [{ purchasedAt: 'asc' }, { id: 'asc' }],
    }),
    db.mockSettlement.findMany({
      where: { confirmedAt: period },
      select: {
        id: true, kind: true, orderId: true, returnRequestId: true, amount: true, currency: true, confirmedAt: true,
        order: { select: { id: true, status: true, total: true, currency: true, items: { select: lineSelect } } },
        returnRequest: { select: { id: true, orderId: true, productId: true, qty: true, status: true } },
      },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
    }),
  ], { isolationLevel: 'RepeatableRead' });
  return { orders, settlements };
}

export async function buildSalesReport(db, range) {
  return calculateSalesReport(range, await loadSalesReportRows(db, range));
}
