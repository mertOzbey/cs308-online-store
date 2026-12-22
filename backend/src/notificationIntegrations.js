import { applyCampaign } from './campaignService.js';
import { enqueueNotification, enqueueNotifications } from './notificationOutbox.js';

const minorUnits = amount => BigInt(amount.toFixed(2).replace('.', ''));

export async function enqueueCampaignNotifications(tx, campaign) {
  const itemsById = new Map(campaign.items.map(item => [item.productId, item]));
  const favorites = await tx.favorite.findMany({
    where: { productId: { in: [...itemsById.keys()] }, customer: { role: 'CUSTOMER' } },
    select: {
      customerId: true,
      customer: { select: { email: true } },
      product: { select: { id: true, name: true } },
    },
    orderBy: [{ customerId: 'asc' }, { productId: 'asc' }],
  });
  const digests = new Map();
  for (const { customerId, customer, product } of favorites) {
    if (!digests.has(customerId)) digests.set(customerId, { recipient: customer.email, items: [] });
    const { productId, basePrice, discountedPrice } = itemsById.get(product.id);
    digests.get(customerId).items.push({ productId, name: product.name, basePrice, discountedPrice });
  }

  return enqueueNotifications(tx, Array.from(digests, ([customerId, { recipient, items }]) => ({
    kind: 'DISCOUNT', dedupeKey: `discount:${campaign.id}:${customerId}`, recipient,
    payload: { campaignId: campaign.id, rate: campaign.rate, currency: 'TRY', items },
  })));
}

// The server worker also polls independently, so the wakeup is optional.
export async function applyCampaignWithNotifications(db, input, { wake } = {}) {
  let applied = false;
  const campaign = await applyCampaign(db, input, {
    async afterApply(tx, created) {
      await enqueueCampaignNotifications(tx, created);
      applied = true;
    },
  });
  if (applied && wake) {
    // A wakeup is a hint after commit. The durable row survives a wakeup failure.
    try { await wake(); } catch { /* The next poll will recover pending rows. */ }
  }
  return campaign;
}

// Called after the settlement and refunded state have been written, in the same tx.
export async function enqueueRefundNotification(tx, confirmedSettlement) {
  if (confirmedSettlement?.kind !== 'RETURN_REFUND' || !Number.isInteger(confirmedSettlement.id)) {
    return false;
  }
  const settlement = await tx.mockSettlement.findUnique({ where: { id: confirmedSettlement.id } });
  if (settlement?.kind !== 'RETURN_REFUND' || !settlement.confirmedAt) return false;

  const request = await tx.returnRequest.findUnique({
    where: { id: settlement.returnRequestId },
    include: { item: { include: { order: true } } },
  });
  const order = request?.item.order;
  if (!request || request.status !== 'refunded' || !request.refundedAt ||
      order.id !== settlement.orderId || request.customerId !== order.customerId ||
      settlement.currency !== order.currency || request.qty > request.item.quantity ||
      minorUnits(settlement.amount) !== minorUnits(request.item.unitPrice) * BigInt(request.qty)) {
    throw new TypeError('Confirmed refund does not match its purchase snapshot.');
  }

  return enqueueNotification(tx, {
    kind: 'REFUND', dedupeKey: `refund:${settlement.operationKey}:${order.customerId}`,
    recipient: order.customerEmail,
    payload: {
      orderId: order.id, returnRequestId: request.id, productId: request.productId,
      name: request.item.name, qty: request.qty, amount: settlement.amount.toFixed(2),
      currency: settlement.currency, reference: settlement.mockReference,
    },
  });
}
