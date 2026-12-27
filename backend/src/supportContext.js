import { supportProfile } from './supportProfile.js';
import { failSupport, requireSupportMembership, supportInput, supportInteger } from './supportService.js';

const orderLimit = 20;
const favoriteLimit = 100;
const productSelect = { id: true, name: true, price: true };
const closed = () => failSupport(409, 'CONVERSATION_CLOSED', 'This conversation is closed.');

function cartItems(input) {
  const { items } = supportInput(input, ['items']);
  if (!Array.isArray(items) || items.length > 100) {
    failSupport(400, 'INVALID_CART', 'Provide up to 100 cart items.');
  }
  const seen = new Set();
  for (const item of items) {
    const { productId, quantity } = supportInput(item, ['productId', 'quantity']);
    if (!Number.isInteger(productId) || productId < 1 || productId > 2147483647 || seen.has(productId) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      failSupport(400, 'INVALID_CART', 'Use distinct product IDs and quantities from 1 to 999.');
    }
    seen.add(productId);
  }
  return items;
}

// Only the customer's IDs and quantities are persisted. Product.price includes
// active discounts. Re-read it even when the cart snapshot has not changed.
async function quotedItems(tx, items) {
  const products = await tx.product.findMany({
    where: { listingState: 'listed', id: { in: items.map(item => item.productId) } },
    select: productSelect,
  });
  const byId = new Map(products.map(p => [p.id, p]));
  return items.map(({ productId, quantity }) => {
    const product = byId.get(productId);
    return { productId, quantity, name: product?.name ?? null, unitPrice: product?.price.toFixed(2) ?? null };
  });
}

const cartDto = (updatedAt, items) => ({ source: 'customer-local', updatedAt, items });

async function replaceCart(db, actor, id, input) {
  if (actor.kind !== 'CUSTOMER') failSupport(403, 'CUSTOMER_REQUIRED', 'A customer account is required.');
  const items = cartItems(input);
  return db.$transaction(async tx => {
    await requireSupportMembership(tx, actor, id);
    // Serialize with close and bump the conversation timestamp for live clients.
    // Never allocate a message sequence or reserve inventory for this snapshot.
    const { count } = await tx.supportConversation.updateMany({
      where: { id, customerId: actor.id, status: { not: 'closed' } },
      data: { nextSequence: { increment: 0 } },
    });
    if (!count) closed();
    const lines = await quotedItems(tx, items);
    if (lines.some(item => item.name === null)) {
      failSupport(400, 'INVALID_CART', 'One or more products are unavailable.');
    }
    const cart = await tx.supportCart.upsert({
      where: { conversationId: id }, create: { conversationId: id, items }, update: { items },
      select: { updatedAt: true },
    });
    return cartDto(cart.updatedAt, lines);
  });
}

async function readContext(db, actor, id) {
  if (actor.kind !== 'SUPPORT_AGENT') failSupport(403, 'SUPPORT_AGENT_REQUIRED', 'Support agent access required.');
  return db.$transaction(async tx => {
    const { status, ownerType, customerId } = await requireSupportMembership(tx, actor, id);
    if (status === 'closed') closed();
    const asOf = new Date();
    if (ownerType === 'GUEST') return { asOf, source: 'guest', customer: null };
    const profile = await supportProfile(tx, customerId);
    if (!profile) failSupport(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');

    const snapshot = await tx.supportCart.findUnique({ where: { conversationId: id } });
    const cart = snapshot ? cartDto(snapshot.updatedAt, await quotedItems(tx, snapshot.items)) : null;
    const orders = await tx.order.findMany({
      where: { customerId }, orderBy: [{ purchasedAt: 'desc' }, { id: 'desc' }], take: orderLimit + 1,
      select: {
        id: true, purchasedAt: true, status: true,
        items: { orderBy: { productId: 'asc' }, select: { productId: true, name: true, quantity: true } },
      },
    });
    const favorites = await tx.product.findMany({
      where: { listingState: 'listed', favorites: { some: { customerId } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }], take: favoriteLimit + 1, select: productSelect,
    });
    return {
      asOf, source: 'store',
      customer: {
        profile, cart,
        orders: orders.slice(0, orderLimit).map(order => ({
          orderId: order.id, purchasedAt: order.purchasedAt, items: order.items,
          status: order.status === 'in_transit' ? 'in-transit' : order.status,
        })),
        favorites: favorites.slice(0, favoriteLimit).map(p => ({
          productId: p.id, name: p.name, unitPrice: p.price.toFixed(2),
        })),
        hasMoreOrders: orders.length > orderLimit,
        hasMoreFavorites: favorites.length > favoriteLimit,
      },
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export function registerSupportContext(router, db) {
  router.put('/conversations/:id/cart', async (req, res) => {
    supportInput(req.query, []);
    res.json(await replaceCart(db, req.support.actor, supportInteger(req.params.id), req.body));
  });
  router.get('/conversations/:id/context', async (req, res) => {
    supportInput(req.query, []);
    if (req.body !== undefined) failSupport(400, 'INVALID_INPUT', 'Context requests do not accept a body.');
    res.json(await readContext(db, req.support.actor, supportInteger(req.params.id)));
  });
}
