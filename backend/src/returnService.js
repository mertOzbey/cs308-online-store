export const RETURN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const RETURN_STATES = ['pending', 'approved', 'received', 'refunded', 'rejected'];
export class ReturnError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new ReturnError(status, code, message); };
export const validId = n => Number.isInteger(n) && n > 0 && n <= 2147483647;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseReturn(body) {
  if (!body || !validId(body.productId) || !validId(body.qty) || typeof body.idempotencyKey !== 'string' || !uuid.test(body.idempotencyKey)) {
    fail(400, 'INVALID_RETURN', 'Product, positive integer quantity and UUID key are required.');
  }
  return { productId: body.productId, qty: body.qty, idempotencyKey: body.idempotencyKey.toLowerCase() };
}
export function returnEligible(order, now = new Date()) {
  return order.status === 'delivered' && now.getTime() <= order.purchasedAt.getTime() + RETURN_WINDOW_MS && now >= order.purchasedAt;
}
export function remainingQty(item, requests) {
  return Math.max(0, item.quantity - requests.filter(r => r.productId === item.productId && r.status !== 'rejected').reduce((sum, r) => sum + r.qty, 0));
}
function paidAmount(unitPrice, qty) {
  const cents = BigInt(unitPrice.toFixed(2).replace('.', '')) * BigInt(qty);
  const digits = cents.toString().padStart(3, '0');
  return digits.slice(0, -2) + '.' + digits.slice(-2);
}
function present(r, item, order, remainingQuantity) {
  const settlement = r.settlement;
  const refund = r.status === 'refunded' && settlement?.kind === 'RETURN_REFUND' &&
    settlement.returnRequestId === r.id && settlement.orderId === order.id &&
    r.customerId === order.customerId && settlement.currency === order.currency &&
    settlement.amount.toFixed(2) === paidAmount(item.unitPrice, r.qty) &&
    r.refundedAt && settlement.confirmedAt.getTime() === r.refundedAt.getTime()
    ? { amount: settlement.amount.toFixed(2), currency: settlement.currency,
        reference: settlement.mockReference, confirmedAt: settlement.confirmedAt }
    : null;
  return {
    id: r.id, orderId: r.orderId, productId: r.productId, qty: r.qty, status: r.status,
    itemName: item.name, purchasedQty: item.quantity, unitPrice: item.unitPrice.toFixed(2),
    paidAmount: paidAmount(item.unitPrice, r.qty), currency: order.currency,
    createdAt: r.createdAt, updatedAt: r.updatedAt, decidedAt: r.decidedAt,
    decidedById: r.decidedById, decisionReason: r.decisionReason,
    receivedAt: r.receivedAt, receivedById: r.receivedById, refundedAt: r.refundedAt,
    ...(refund ? { refund } : {}),
    ...(remainingQuantity === undefined ? {} : { remainingQty: remainingQuantity }),
  };
}
async function orderFor(db, customerId, orderId) {
  const order = await db.order.findFirst({ where: { id: orderId, customerId }, include: { items: true } });
  if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
  return order;
}
const requestsFor = (db, orderId) => db.returnRequest.findMany({ where: { orderId }, orderBy: { id: 'desc' }, include: { settlement: true } });
export async function listCustomerReturns(db, customerId, orderId, now = new Date()) {
  const order = await orderFor(db, customerId, orderId);
  const requests = await requestsFor(db, orderId);
  const eligible = returnEligible(order, now);
  return {
    orderId, eligible, deadline: new Date(order.purchasedAt.getTime() + RETURN_WINDOW_MS),
    items: order.items.map(item => ({
      productId: item.productId, name: item.name, purchasedQty: item.quantity,
      remainingQty: remainingQty(item, requests),
    })),
    requests: requests.filter(r => r.customerId === customerId).map(r => {
      const item = order.items.find(i => i.productId === r.productId);
      return present(r, item, order, remainingQty(item, requests));
    }),
  };
}
export async function createReturn(db, customerId, orderId, body, clock = () => new Date()) {
  const input = parseReturn(body);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(async tx => {
        // The serializable transaction protects the aggregate against concurrent
        // inserts; the unique customer/key index arbitrates retries across orders.
        const order = await orderFor(tx, customerId, orderId);
        const existing = await tx.returnRequest.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey: input.idempotencyKey } }, include: { settlement: true } });
        if (existing) {
          if (existing.orderId !== orderId || existing.productId !== input.productId || existing.qty !== input.qty) fail(409, 'IDEMPOTENCY_CONFLICT', 'This key was already used for a different request.');
          const item = order.items.find(i => i.productId === existing.productId);
          return { replay: true, request: present(existing, item, order, remainingQty(item, await requestsFor(tx, orderId))) };
        }
        const item = order.items.find(i => i.productId === input.productId);
        if (!item) fail(404, 'ITEM_NOT_FOUND', 'Order item not found.');
        if (!returnEligible(order, clock())) fail(409, 'RETURN_INELIGIBLE', 'Only delivered orders within 30 days of purchase can be returned.');
        // Lock the existing item through Prisma (works in isolated test schemas).
        // A zero increment keeps the immutable purchased quantity unchanged.
        await tx.orderItem.update({ where: { orderId_productId: { orderId, productId: input.productId } }, data: { quantity: { increment: 0 } } });
        const remaining = remainingQty(item, await requestsFor(tx, orderId));
        if (input.qty > remaining) fail(409, 'RETURN_QUANTITY', 'Requested quantity exceeds the remaining returnable quantity.');
        const request = await tx.returnRequest.create({ data: { ...input, customerId, orderId } });
        return { replay: false, request: present(request, item, order, remaining - input.qty) };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (!['P2002', 'P2034'].includes(error.code) || attempt === 2) throw error;
    }
  }
}
const include = { item: { include: { order: true } }, settlement: true };
export async function listSalesReturns(db, status) {
  if (status !== undefined && !RETURN_STATES.includes(status)) fail(400, 'INVALID_STATUS', 'Unknown return status.');
  const rows = await db.returnRequest.findMany({ where: status ? { status } : {}, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include });
  return rows.map(r => present(r, r.item, r.item.order));
}
export async function changeReturn(db, id, actorId, action, body = {}) {
  let expected, data;
  const now = new Date();
  if (action === 'decision') {
    if (!body || !['approve', 'reject'].includes(body.decision) || (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 1000))) {
      fail(400, 'INVALID_DECISION', 'An approve or reject decision and optional reason are required.');
    }
    expected = 'pending';
    data = { status: body.decision === 'approve' ? 'approved' : 'rejected', decidedAt: now, decidedById: actorId, decisionReason: body.reason?.trim() || null };
  } else {
    expected = 'approved';
    data = { status: 'received', receivedAt: now, receivedById: actorId };
  }
  return db.$transaction(async tx => {
    const changed = await tx.returnRequest.updateMany({ where: { id, status: expected }, data });
    const row = await tx.returnRequest.findUnique({ where: { id }, include });
    if (!row) fail(404, 'RETURN_NOT_FOUND', 'Return request not found.');
    if (changed.count !== 1) fail(409, 'INVALID_TRANSITION', 'Return status has already changed or this action is not allowed.');
    return present(row, row.item, row.item.order);
  });
}
