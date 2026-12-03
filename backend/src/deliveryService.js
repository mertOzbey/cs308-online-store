const deliverySelect = {
  id: true,
  customerName: true,
  customerId: true,
  total: true,
  currency: true,
  deliveryAddress: true,
  purchasedAt: true,
  updatedAt: true,
  status: true,
  items: {
    orderBy: { productId: 'asc' },
    select: {
      productId: true,
      name: true,
      quantity: true,
      lineTotal: true,
    },
  },
};

export async function listDeliveries(db) {
  const orders = await db.order.findMany({
    select: deliverySelect,
    orderBy: [
      { purchasedAt: 'desc' },
      { id: 'desc' },
    ],
  });

  return orders.map(({ id, status, ...order }) => ({
    orderId: id,
    ...order,
    status: status === 'in_transit'
      ? 'in-transit'
      : status,
  }));
}

export class DeliveryError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function parseDeliveryTransition(body) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !['processing', 'in-transit', 'delivered'].includes(body.status)
  ) {
    throw new DeliveryError(
      400,
      'INVALID_DELIVERY_STATUS',
      'Invalid delivery status.'
    );
  }

  if (body.status === 'processing') {
    throw new DeliveryError(
      409,
      'INVALID_STATUS_TRANSITION',
      'Orders cannot return to processing.'
    );
  }

  if (body.status === 'in-transit') {
    return {
      expectedStatus: 'processing',
      nextStatus: 'in_transit',
    };
  }

  return {
    expectedStatus: 'in_transit',
    nextStatus: 'delivered',
  };
}

export async function updateDeliveryStatus(db, orderId, body) {
  const { expectedStatus, nextStatus } =
    parseDeliveryTransition(body);

  return db.$transaction(async (tx) => {
    const result = await tx.order.updateMany({
      where: {
        id: orderId,
        status: expectedStatus,
      },
      data: {
        status: nextStatus,
      },
    });

    if (result.count === 0) {
      const existing = await tx.order.findUnique({
        where: { id: orderId },
        select: { id: true },
      });

      if (!existing) {
        throw new DeliveryError(
          404,
          'ORDER_NOT_FOUND',
          'Order not found.'
        );
      }

      throw new DeliveryError(
        409,
        'INVALID_STATUS_TRANSITION',
        'Order status has changed or transition is not allowed.'
      );
    }

    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        updatedAt: true,
      },
    });

    return {
      orderId: order.id,
      status: order.status === 'in_transit'
        ? 'in-transit'
        : order.status,
      updatedAt: order.updatedAt,
    };
  });
}
