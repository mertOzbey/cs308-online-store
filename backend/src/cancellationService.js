import { randomUUID } from 'node:crypto';

const MAX_INT = 2_147_483_647;

export class CancellationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CancellationError';
    this.code = code;
  }
}

function receipt(order, settlement) {
  return {
    orderId: order.id,
    status: 'cancelled',
    cancelledAt: order.cancelledAt.toISOString(),
    settlement: {
      kind: settlement.kind,
      operationKey: settlement.operationKey,
      amount: settlement.amount.toFixed(2),
      currency: settlement.currency,
      mockReference: settlement.mockReference,
      confirmedAt: settlement.confirmedAt.toISOString(),
    },
  };
}

async function replayCancellation(tx, owner, operationKey) {
  const order = await tx.order.findFirst({
    where: owner,
    select: {
      id: true, status: true, cancelledAt: true, total: true, currency: true,
      settlements: { where: { operationKey } },
    },
  });
  if (!order) {
    throw new CancellationError('ORDER_NOT_FOUND', 'Order not found.');
  }
  if (order.status !== 'cancelled') {
    throw new CancellationError('ORDER_NOT_CANCELLABLE', 'Only processing orders can be cancelled.');
  }

  const [settlement] = order.settlements;
  if (!settlement || settlement.kind !== 'CANCEL_VOID' || !settlement.amount.eq(order.total) ||
      settlement.currency !== order.currency || settlement.confirmedAt.getTime() !== order.cancelledAt?.getTime()) {
    throw new CancellationError('CANCELLATION_INCONSISTENT', 'The cancellation has no matching void.');
  }
  return receipt(order, settlement);
}

// customerId must come from the authenticated session. Never accept prices or items from the caller.
export async function cancelOrder(db, input) {
  const { customerId, orderId } = input ?? {};
  if (![customerId, orderId].every(id => Number.isInteger(id) && id > 0 && id <= MAX_INT)) {
    throw new CancellationError('INVALID_CANCELLATION', 'Valid customer and order IDs are required.');
  }
  const owner = { id: orderId, customerId, customer: { role: 'CUSTOMER' } };
  const operationKey = `cancel:${orderId}`;

  return db.$transaction(async (tx) => {
    // The same processing predicate guards dispatch. After a competing UPDATE
    // commits, PostgreSQL rechecks it and the next statement sees the winner.
    const [order] = await tx.order.updateManyAndReturn({
      where: { ...owner, status: 'processing' },
      data: { status: 'cancelled', cancelledAt: new Date() },
      select: { id: true, total: true, currency: true, cancelledAt: true },
    });
    if (!order) return replayCancellation(tx, owner, operationKey);

    const items = await tx.orderItem.findMany({
      where: { orderId }, orderBy: { productId: 'asc' },
      select: { productId: true, quantity: true },
    });
    if (!items.length || order.currency !== 'TRY' || !order.total.isFinite() || !order.total.gt(0)) {
      throw new CancellationError('CANCELLATION_INCONSISTENT', 'A paid order with items is required.');
    }

    // Match checkout lock order. Restore counters on removed products too,
    // leaving listing state and current catalog prices alone.
    for (const { productId, quantity } of items) {
      const { count } = await tx.product.updateMany({
        where: {
          id: productId,
          stockQuantity: { lte: MAX_INT - quantity },
          salesCount: { gte: quantity },
        },
        data: { stockQuantity: { increment: quantity }, salesCount: { decrement: quantity } },
      });
      if (count !== 1) {
        throw new CancellationError('INVENTORY_CONFLICT', 'Inventory cannot be restored safely.');
      }
    }

    // In this mock, inserting the confirmed ledger entry IS the void.
    const settlement = await tx.mockSettlement.create({ data: {
      orderId, kind: 'CANCEL_VOID', operationKey, amount: order.total, currency: order.currency,
      mockReference: `mock-void-${randomUUID()}`, confirmedAt: order.cancelledAt,
    } });
    return receipt(order, settlement);
  }, { isolationLevel: 'ReadCommitted' });
}
