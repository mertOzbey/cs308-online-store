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
