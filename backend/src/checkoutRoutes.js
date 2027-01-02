import { createHash } from 'node:crypto';
import { Router } from 'express';
import { confirmApprovedOrder } from './approvedOrder.js';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import {
  createMockBankAdapter,
  defaultMockPaymentReference,
  MOCK_PAYMENT_TOKENS,
  MockBankIdempotencyError,
  MockBankValidationError,
} from './mockBankAdapter.js';
import {
  createMockPaymentService,
  MockPaymentRequestError,
  normalizeCheckoutRequest,
} from './mockPaymentService.js';
import { createSessionService } from './sessions.js';

function requestFingerprint(checkout) {
  return createHash('sha256').update(JSON.stringify({
    items: checkout.items,
    paymentToken: checkout.paymentToken,
  })).digest('hex');
}

function money(value) {
  return typeof value?.toFixed === 'function' ? value.toFixed(2) : String(value);
}

function serializeOrder(order) {
  return {
    orderId: order.id,
    customerId: order.customerId,
    purchasedAt: order.purchasedAt instanceof Date
      ? order.purchasedAt.toISOString()
      : new Date(order.purchasedAt).toISOString(),
    status: order.status === 'in_transit' ? 'in-transit' : order.status,
    currency: order.currency,
    items: order.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: money(item.unitPrice),
      lineTotal: money(item.lineTotal),
    })),
    total: money(order.total),
    invoiceNumber: order.invoiceNumber,
  };
}

function knownFailure(error) {
  if (!error || typeof error !== 'object') return null;
  if (error instanceof MockPaymentRequestError || error instanceof MockBankValidationError) {
    return { status: 400, body: { code: 'INVALID_CHECKOUT', error: error.message } };
  }
  if (error instanceof MockBankIdempotencyError || error.code === 'IDEMPOTENCY_KEY_REUSED') {
    return { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED', error: error.message } };
  }
  if (error.code === 'PAYMENT_DECLINED') {
    return { status: 402, body: { code: error.code, error: error.message } };
  }
  if (error.code === 'STOCK_CONFLICT') {
    return { status: 409, body: { code: error.code, error: error.message, items: error.items } };
  }
  if (error.code === 'INVALID_CHECKOUT') {
    return { status: 400, body: { code: error.code, error: error.message } };
  }
  return null;
}

export function createCheckoutRouter(prisma, authConfig, {
  bank = createMockBankAdapter(),
  invoiceEmail = { enabled: false, deliver: async () => ({ status: 'disabled' }) },
} = {}) {
  const router = Router();
  const auth = createAuthentication(
    createSessionService(prisma, { ttlSeconds: authConfig.ttlSeconds }),
    authConfig,
  );
  let payments;
  const attempts = new Map();

  function paymentService() {
    payments ??= createMockPaymentService({ prisma, bank });
    return payments;
  }

  async function deliverInvoice(order) {
    try {
      return await invoiceEmail.deliver({ customerId: order.customerId, orderId: order.id });
    } catch {
      // Never include the recipient or SMTP error in logs. A persisted order is
      // still a successful checkout even if this post-commit side effect fails.
      console.error(`Invoice mail failed for order ${order.id}.`);
      return { status: 'failed', invoiceNumber: order.invoiceNumber };
    }
  }

  async function complete(customerId, checkout) {
    try {
      // Every committed checkout survives a restart or another server instance.
      // Replay its purchased snapshot before consulting a changed/removed catalog
      // or asking the mock bank to authorize the same purchase again.
      const persisted = await prisma.order.findUnique({
        where: { customerId_idempotencyKey: { customerId, idempotencyKey: checkout.idempotencyKey } },
        include: { items: { orderBy: { productId: 'asc' } }, invoiceEmail: true },
      });
      if (persisted) {
        if (checkout.paymentToken !== MOCK_PAYMENT_TOKENS.approved ||
            persisted.items.length !== checkout.items.length || persisted.items.some((item, index) =>
              item.productId !== checkout.items[index].productId || item.quantity !== checkout.items[index].quantity)) {
          return { ...knownFailure(new MockBankIdempotencyError()), forgetAttempt: true };
        }
        const { invoiceEmail: delivery, invoiceNumber } = persisted;
        const invoiceEmailResult = persisted.status === 'cancelled'
          ? delivery ? {
            status: delivery.status, invoiceNumber, messageId: delivery.messageId,
            attemptCount: delivery.attemptCount,
          } : { status: 'disabled' }
          : await deliverInvoice(persisted);
        return {
          status: 201,
          order: persisted,
          body: {
            payment: { status: 'approved', reference: persisted.mockPaymentReference ??
              defaultMockPaymentReference({ customerId, idempotencyKey: checkout.idempotencyKey }) },
            order: serializeOrder(persisted),
            invoiceEmail: invoiceEmailResult,
          },
        };
      }

      const authorization = await paymentService().authorize(customerId, checkout);
      const order = await confirmApprovedOrder(prisma, {
        customerId,
        idempotencyKey: checkout.idempotencyKey,
        ...authorization,
      });
      const invoiceEmailResult = await deliverInvoice(order);
      return {
        status: 201,
        order,
        body: {
          payment: {
            status: authorization.payment.status,
            reference: authorization.payment.reference,
          },
          order: serializeOrder(order),
          invoiceEmail: invoiceEmailResult,
        },
      };
    } catch (error) {
      const failure = knownFailure(error);
      if (failure) return failure;
      throw error;
    }
  }

  // Only customers buy: staff accounts get 403 before any payment attempt or order.
  router.post('/', auth.requireAuth, requireRoles('CUSTOMER'), async (req, res) => {
    let checkout;
    try {
      checkout = normalizeCheckoutRequest(req.body);
    } catch (error) {
      const failure = knownFailure(error);
      if (failure) return res.status(failure.status).json(failure.body);
      throw error;
    }

    const scope = `${req.user.id}:${checkout.idempotencyKey}`;
    const fingerprint = requestFingerprint(checkout);
    let attempt = attempts.get(scope);
    const replaying = Boolean(attempt);
    if (attempt && attempt.fingerprint !== fingerprint) {
      return res.status(409).json({
        code: 'IDEMPOTENCY_KEY_REUSED',
        error: 'The payment attempt key was already used for different payment details.',
      });
    }

    if (!attempt) {
      attempt = { fingerprint };
      attempt.result = complete(req.user.id, checkout).catch((error) => {
        if (attempts.get(scope) === attempt) attempts.delete(scope);
        throw error;
      });
      attempts.set(scope, attempt);
    }

    try {
      const result = await attempt.result;
      if (result.forgetAttempt && attempts.get(scope) === attempt) attempts.delete(scope);
      const persisted = replaying && result.status === 201 ? await prisma.order.findUniqueOrThrow({
        where: { id: result.order.id, customerId: req.user.id },
        select: { status: true },
      }) : null;
      const status = persisted?.status ?? result.order?.status;
      if (replaying && result.status === 201 && status !== 'cancelled' && result.body.invoiceEmail.status === 'failed') {
        attempt.emailRetry ??= deliverInvoice(result.order).finally(() => {
          delete attempt.emailRetry;
        });
        const invoiceEmailResult = await attempt.emailRetry;
        result.body = { ...result.body, invoiceEmail: invoiceEmailResult };
      }
      const body = persisted ? {
        ...result.body,
        order: { ...result.body.order, status: status === 'in_transit' ? 'in-transit' : status },
      } : result.body;
      return res.status(result.status).json(body);
    } catch {
      console.error('Checkout could not be completed.');
      return res.status(503).json({ error: 'Checkout is temporarily unavailable.' });
    }
  });

  return router;
}
