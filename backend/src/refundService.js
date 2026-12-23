import { randomUUID } from 'node:crypto';
import { ReturnError, validId } from './returnService.js';
import { minorUnits, moneyString, refundAmount } from './refundMoney.js';
import { enqueueRefundNotification } from './notificationIntegrations.js';

const MAX_INT = 2_147_483_647;
const fail = (status, code, message) => { throw new ReturnError(status, code, message); };
const inconsistent = () => fail(503, 'REFUND_INCONSISTENT', 'Refund records do not match the purchase. Please contact support.');
const keyFor = id => `return:${id}`;

function purchaseAmount(request, order, item) {
  if (!item || request.orderId !== order.id || request.customerId !== order.customerId ||
      request.productId !== item.productId || !validId(item.quantity) || !validId(request.qty) ||
      request.qty > item.quantity || order.currency !== 'TRY') inconsistent();
  try {
    const amount = refundAmount(item.unitPrice, request.qty);
    if (minorUnits(item.lineTotal) !== refundAmount(item.unitPrice, item.quantity) ||
        amount > minorUnits(order.total)) inconsistent();
    return amount;
  } catch (error) {
    if (error instanceof ReturnError) throw error;
    inconsistent();
  }
}

function matchingSettlement(row, request, order, amount) {
  return row && row.kind === 'RETURN_REFUND' && row.operationKey === keyFor(request.id) &&
    row.returnRequestId === request.id && row.orderId === order.id && row.currency === order.currency &&
    minorUnits(row.amount) === amount && typeof row.mockReference === 'string' && row.mockReference.trim() &&
    row.confirmedAt?.getTime() === request.refundedAt?.getTime() && !!request.refundedAt;
}

function receipt(request, settlement) {
  return {
    id: request.id, orderId: request.orderId, productId: request.productId, qty: request.qty,
    status: 'refunded', refundedAt: request.refundedAt.toISOString(),
    refund: {
      amount: settlement.amount.toFixed(2), currency: settlement.currency,
      reference: settlement.mockReference, confirmedAt: settlement.confirmedAt.toISOString(),
    },
  };
}

// Serializable reads protect the cumulative cap even when distinct eligible
// requests on one purchase race. The status CAS and unique ledger identity
// prevent double execution. Retry only known serialization conflicts.
export async function refundReturn(db, { returnId, actorId } = {}, { enqueue = enqueueRefundNotification } = {}) {
  if (!validId(returnId) || !validId(actorId)) fail(400, 'INVALID_REFUND', 'Valid return and actor IDs are required.');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.$transaction(async tx => {
        const actor = await tx.user.findFirst({ where: { id: actorId, role: 'SALES_MANAGER' }, select: { id: true } });
        if (!actor) fail(403, 'REFUND_FORBIDDEN', 'Only sales managers can issue refunds.');
        const request = await tx.returnRequest.findUnique({ where: { id: returnId }, include: { settlement: true, item: { include: { order: { include: { items: true, settlements: true } } } } } });
        if (!request) fail(404, 'RETURN_NOT_FOUND', 'Return request not found.');
        const { item } = request;
        const order = item.order;
        if (order.status !== 'delivered' || !['received', 'refunded'].includes(request.status)) {
          fail(409, 'REFUND_INELIGIBLE', 'Only physically received returns from delivered orders can be refunded.');
        }
        if (!request.receivedAt || !request.receivedById) inconsistent();
        const amount = purchaseAmount(request, order, item);
        const requests = await tx.returnRequest.findMany({ where: { orderId: order.id }, include: { settlement: true } });
        const items = new Map(order.items.map(i => [i.productId, i]));
        const byId = new Map(requests.map(r => [r.id, r]));
        let refundedTotal = 0n;
        const refundedQty = new Map();
        for (const settlement of order.settlements) {
          const linked = byId.get(settlement.returnRequestId);
          if (!linked || linked.status !== 'refunded') inconsistent();
          const original = items.get(linked.productId);
          const paid = purchaseAmount(linked, order, original);
          if (!matchingSettlement(settlement, linked, order, paid)) inconsistent();
          refundedTotal += paid;
          refundedQty.set(linked.productId, (refundedQty.get(linked.productId) ?? 0n) + BigInt(linked.qty));
        }
        for (const row of requests) {
          if (row.status === 'refunded' && (!row.settlement || row.settlement.orderId !== order.id)) inconsistent();
        }
        const replay = request.status === 'refunded';
        const total = refundedTotal + (replay ? 0n : amount);
        const qty = (refundedQty.get(item.productId) ?? 0n) + (replay ? 0n : BigInt(request.qty));
        if (total > minorUnits(order.total) || qty > BigInt(item.quantity) ||
            [...refundedQty].some(([productId, n]) => n > BigInt(items.get(productId).quantity))) {
          fail(409, 'REFUND_LIMIT', 'Refund exceeds the original purchased quantity or amount.');
        }
        if (replay) {
          if (!matchingSettlement(request.settlement, request, order, amount)) inconsistent();
          return receipt(request, request.settlement);
        }
        if (request.settlement || request.refundedAt) inconsistent();
        const confirmedAt = new Date();
        const claimed = await tx.returnRequest.updateMany({ where: { id: returnId, status: 'received', refundedAt: null }, data: { status: 'refunded', refundedAt: confirmedAt } });
        if (claimed.count !== 1) fail(409, 'REFUND_CONFLICT', 'Return status changed. Refresh and retry.');
        const restored = await tx.product.updateMany({ where: {
          id: item.productId, stockQuantity: { gte: 0, lte: MAX_INT - request.qty }, salesCount: { gte: request.qty },
        }, data: { stockQuantity: { increment: request.qty }, salesCount: { decrement: request.qty } } });
        if (restored.count !== 1) fail(409, 'INVENTORY_CONFLICT', 'Inventory cannot be restored safely.');
        const settlement = await tx.mockSettlement.create({ data: {
          orderId: order.id, returnRequestId: returnId, kind: 'RETURN_REFUND', operationKey: keyFor(returnId),
          amount: moneyString(amount), currency: order.currency, mockReference: `mock-refund-${randomUUID()}`, confirmedAt,
        } });
        // No SMTP in the transaction. The committed outbox is polled by the
        // existing notification worker. An enqueue failure rolls back everything.
        if (!await enqueue(tx, settlement)) inconsistent();
        return receipt({ ...request, refundedAt: confirmedAt }, settlement);
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error.code !== 'P2034' || attempt === 4) throw error;
    }
  }
}
