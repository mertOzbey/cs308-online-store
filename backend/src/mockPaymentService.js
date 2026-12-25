import { createHash } from 'node:crypto';
import { parseCartItems } from './cartValidation.js';
import { getSyntheticTestCard } from './mockBankAdapter.js';

const CHECKOUT_FIELDS = ['idempotencyKey', 'items', 'paymentToken'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class MockPaymentRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MockPaymentRequestError';
    this.code = 'INVALID_CHECKOUT';
  }
}

function parsePrice(value) {
  const text = typeof value?.toFixed === 'function' ? value.toFixed(2) : String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new MockPaymentRequestError('A catalog price could not be represented in TRY.');
  }
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatAmount(minorUnits) {
  const text = minorUnits.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

export function normalizeCheckoutRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new MockPaymentRequestError('Checkout details are required.');
  }
  const keys = Object.keys(request).sort();
  if (keys.length !== CHECKOUT_FIELDS.length ||
      keys.some((key, index) => key !== CHECKOUT_FIELDS[index])) {
    throw new MockPaymentRequestError('Checkout accepts only idempotencyKey, items and paymentToken.');
  }
  getSyntheticTestCard(request.paymentToken); // Reject non-token values before fingerprinting.
  let items;
  try {
    items = parseCartItems({ items: request.items });
  } catch (error) {
    throw new MockPaymentRequestError(error.message);
  }
  if (items.length === 0) throw new MockPaymentRequestError('Checkout requires at least one item.');
  if (typeof request.idempotencyKey !== 'string' || !UUID_PATTERN.test(request.idempotencyKey)) {
    throw new MockPaymentRequestError('idempotencyKey must be a UUID.');
  }
  return {
    idempotencyKey: request.idempotencyKey,
    items: items.sort((a, b) => a.productId - b.productId),
    paymentToken: request.paymentToken,
  };
}

async function quoteCurrentCatalog(prisma, items) {
  const products = await prisma.product.findMany({
    where: { listingState: 'listed', id: { in: items.map(({ productId }) => productId) } },
    select: { id: true, price: true },
  });
  const productsById = new Map(products.map((product) => [product.id, product]));
  const missing = items.filter(item => !productsById.has(item.productId));
  if (missing.length) {
    throw Object.assign(new Error('Some items are no longer available in the requested quantity.'), {
      code: 'STOCK_CONFLICT',
      items: missing.map(({ productId, quantity }) => ({
        productId, requestedQuantity: quantity, availableQuantity: 0, reason: 'PRODUCT_NOT_FOUND',
      })),
    });
  }
  let total = 0n;
  for (const item of items) {
    const product = productsById.get(item.productId);
    total += parsePrice(product.price) * BigInt(item.quantity);
  }
  if (total <= 0n) throw new MockPaymentRequestError('The checkout total must be positive.');
  return { amount: formatAmount(total), currency: 'TRY' };
}

export function createMockPaymentService({ prisma, bank }) {
  if (!prisma?.product?.findMany || typeof bank?.authorize !== 'function') {
    throw new TypeError('The mock payment service requires a catalog and bank adapter.');
  }
  return Object.freeze({
    async authorize(customerId, request) {
      const checkout = normalizeCheckoutRequest(request);
      const card = getSyntheticTestCard(checkout.paymentToken);
      const quote = await quoteCurrentCatalog(prisma, checkout.items);
      const requestFingerprint = createHash('sha256').update(JSON.stringify({
        items: checkout.items,
        paymentToken: checkout.paymentToken,
      })).digest('hex');
      const payment = await bank.authorize({
        customerId,
        idempotencyKey: checkout.idempotencyKey,
        amount: quote.amount,
        currency: quote.currency,
        requestFingerprint,
        card,
      });
      return { payment, quote, items: checkout.items };
    },
  });
}
