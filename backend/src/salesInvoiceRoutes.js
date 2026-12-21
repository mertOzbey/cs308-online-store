import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { createSessionService } from './sessions.js';
import { InvoiceDataError, createInvoiceData, formatInvoiceMoney, invoiceOrderInclude } from './invoiceData.js';
import { renderInvoicePdf } from './invoicePdf.js';
import { DateRangeError, parseLocalDateRange } from './localDateRange.js';

// SCRUM-40: sales managers read every customer's invoices for a date range.
// Everything comes from the immutable Order/OrderItem purchase snapshots, never Product.
// Customer and product-manager invoice routes are separate and keep their own rules.

export const DEFAULT_INVOICE_PAGE_SIZE = 25;
export const MAX_INVOICE_PAGE_SIZE = 100;
export const MAX_INVOICE_PAGE = 10_000;
const invoiceNumberPattern = /^[A-Za-z0-9-]{1,100}$/;
// Newest first; id breaks ties so pages never repeat or skip an invoice.
const pageOrder = Object.freeze([{ purchasedAt: 'desc' }, { id: 'desc' }]);
// Only purchase-time contact fields printed on the invoice; never tax ID, home address or account data.
const summarySelect = Object.freeze({
  id: true, invoiceNumber: true, purchasedAt: true, status: true, currency: true, total: true,
  customerName: true, customerEmail: true, _count: { select: { items: true } },
});

export class PageQueryError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PageQueryError';
    this.code = 'PAGE_INVALID';
  }
}

function boundedInteger(value, fallback, maximum, field) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value) || Number(value) > maximum) {
    throw new PageQueryError(`${field} must be a whole number from 1 to ${maximum}.`);
  }
  return Number(value);
}

export function parseInvoicePage({ page, limit } = {}) {
  return {
    page: boundedInteger(page, 1, MAX_INVOICE_PAGE, 'page'),
    limit: boundedInteger(limit, DEFAULT_INVOICE_PAGE_SIZE, MAX_INVOICE_PAGE_SIZE, 'limit'),
  };
}

const presentStatus = (status) => (status === 'in_transit' ? 'in-transit' : status);

function presentSummary(order) {
  return {
    invoiceNumber: order.invoiceNumber,
    orderId: order.id,
    purchasedAt: order.purchasedAt.toISOString(),
    status: presentStatus(order.status),
    currency: order.currency,
    total: formatInvoiceMoney(order.total),
    itemCount: order._count.items,
    customer: { name: order.customerName, email: order.customerEmail },
  };
}

// The same DTO as the customer invoice and the PDF, without the internal account id.
function presentInvoice(order) {
  const { customerId, ...invoice } = createInvoiceData(order);
  return { ...invoice, status: presentStatus(order.status) };
}

export function createSalesInvoiceRouter(db, config) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const { requireAuth } = createAuthentication(sessions, config);

  router.use(requireAuth, requireRoles('SALES_MANAGER'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (req, res) => {
    let range;
    let paging;
    try {
      range = parseLocalDateRange({ from: req.query.from, to: req.query.to });
      paging = parseInvoicePage(req.query);
    } catch (error) {
      if (error instanceof DateRangeError || error instanceof PageQueryError) {
        return res.status(400).json({ code: error.code, error: error.message });
      }
      throw error;
    }
    const where = { purchasedAt: { gte: range.start, lt: range.end } };
    // One snapshot of the database, so total and the page agree with each other.
    const [total, orders] = await db.$transaction([
      db.order.count({ where }),
      db.order.findMany({
        where, select: summarySelect, orderBy: pageOrder,
        skip: (paging.page - 1) * paging.limit, take: paging.limit,
      }),
    ], { isolationLevel: 'RepeatableRead' });
    res.json({
      from: range.from, to: range.to, timeZone: range.timeZone,
      page: paging.page, limit: paging.limit, total,
      totalPages: Math.ceil(total / paging.limit),
      invoices: orders.map(presentSummary),
    });
  });

  async function findInvoice(req) {
    const { invoiceNumber } = req.params;
    if (!invoiceNumberPattern.test(invoiceNumber)) return null;
    const order = await db.order.findUnique({ where: { invoiceNumber }, include: invoiceOrderInclude });
    return order ? presentInvoice(order) : null;
  }

  router.get('/:invoiceNumber', async (req, res) => {
    const invoice = await findInvoice(req);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    res.json(invoice);
  });

  // Rendered on every request from the stored snapshot; no PDF is cached or saved.
  router.get('/:invoiceNumber/pdf', async (req, res) => {
    const invoice = await findInvoice(req);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    const pdf = await renderInvoicePdf(invoice);
    res.set('Content-Disposition', `inline; filename="sulina-invoice-${invoice.invoiceNumber}.pdf"`);
    res.type('application/pdf').send(pdf);
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof InvoiceDataError) console.error('A stored invoice snapshot is invalid.');
    res.set('Cache-Control', 'no-store')
      .status(503).json({ error: 'Invoice information is temporarily unavailable.' });
  });
  return router;
}
