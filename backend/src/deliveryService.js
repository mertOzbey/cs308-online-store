const deliverySelect = {
  id: true,
  customerName: true,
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
