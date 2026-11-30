import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { createSessionService } from './sessions.js';
import { formatInvoiceMoney, loadInvoiceData } from './invoiceData.js';
import { renderInvoicePdf } from './invoicePdf.js';

// History and detail share this projection. Customer contact details belong on the invoice.
const orderSelect = {
  id: true, customerId: true, purchasedAt: true, status: true,
  currency: true, total: true, invoiceNumber: true,
  items: {
    orderBy: { productId: 'asc' },
    select: { productId: true, name: true, quantity: true, unitPrice: true, lineTotal: true },
  },
};

function presentOrder({ id, status, items, total, ...snapshot }) {
  return {
    ...snapshot, orderId: id, status: status === 'in_transit' ? 'in-transit' : status,
    total: formatInvoiceMoney(total),
    items: items.map(item => ({
      ...item, unitPrice: formatInvoiceMoney(item.unitPrice), lineTotal: formatInvoiceMoney(item.lineTotal),
    })),
    invoiceUrl: '/api/invoices/' + encodeURIComponent(snapshot.invoiceNumber),
  };
}

export function createOrderHistoryRouter(db, config, {
  invoiceEmail = { enabled: false, deliver: async () => ({ status: 'disabled' }) },
} = {}) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const { requireAuth } = createAuthentication(sessions, config);

  router.get('/orders', requireAuth, async (req, res) => {
    const orders = await db.order.findMany({
      where: { customerId: req.user.id }, select: orderSelect,
      orderBy: [{ purchasedAt: 'desc' }, { id: 'desc' }],
    });
    res.json(orders.map(presentOrder));
  });

  router.get('/orders/:orderId', requireAuth, async (req, res) => {
    const rawId = req.params.orderId;
    if (!/^[1-9]\d{0,9}$/.test(rawId) || Number(rawId) > 2147483647) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    const order = await db.order.findFirst({
      where: { customerId: req.user.id, id: Number(rawId) }, select: orderSelect,
    });
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    res.json(presentOrder(order));
  });

  async function readInvoice(req) {
    const invoiceNumber = req.params.invoiceNumber;
    if (!invoiceNumber.trim() || invoiceNumber.length > 100) return null;
    try {
      return await loadInvoiceData(db, { customerId: req.user.id, invoiceNumber });
    } catch (error) {
      if (error.code === 'INVOICE_NOT_FOUND') return null;
      throw error;
    }
  }
  router.get('/invoices/:invoiceNumber', requireAuth, async (req, res) => {
    const invoice = await readInvoice(req);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    res.json(invoice);
  });
  router.get('/invoices/:invoiceNumber/pdf', requireAuth, async (req, res) => {
    const invoice = await readInvoice(req);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    res.type('application/pdf').send(await renderInvoicePdf(invoice));
  });
  router.post('/invoices/:invoiceNumber/email', requireAuth, async (req, res) => {
    const invoice = await readInvoice(req);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    if (!invoiceEmail.enabled) {
      return res.status(503).json({
        code: 'INVOICE_EMAIL_DISABLED',
        error: 'Invoice email is not configured.',
      });
    }
    const delivery = await invoiceEmail.deliver({
      customerId: req.user.id,
      invoiceNumber: invoice.invoiceNumber,
    });
    if (delivery.status === 'failed') {
      return res.status(502).json({
        code: 'INVOICE_EMAIL_FAILED',
        error: 'The invoice remains available, but email delivery failed.',
        invoiceEmail: delivery,
      });
    }
    return res.json({ invoiceEmail: delivery });
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(503).json({ error: 'Order information is temporarily unavailable.' });
  });
  return router;
}
