import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { createSessionService } from './sessions.js';
import { parseProductId } from './reviewRoutes.js';
import { createInvoiceDocuments } from './invoicePdf.js';
import { invoiceOrderInclude } from './invoiceData.js';
import { createDiscountAdminRouter } from './discountAdminRoutes.js';

const textFields = ['name', 'model', 'serialNumber', 'description', 'warrantyStatus', 'distributorInformation'];
const validStock = value => Number.isInteger(value) && value >= 0 && value <= 2147483647;
const validText = value => typeof value === 'string' && value.trim() && value.length <= 1000 && !value.includes('\0');
// Decimal(12,2) TRY amounts as strings; zero is only valid as the unpriced placeholder.
const validAmount = value => typeof value === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(value);
const validPrice = value => validAmount(value) && /[1-9]/.test(value);
const PRICEABLE_STATES = ['awaiting_price', 'listed'];
const pricingSelect = { id: true, name: true, model: true, serialNumber: true, price: true,
  stockQuantity: true, listingState: true, category: { select: { name: true } } };

export function createCatalogAdminRouter(db, config, options = {}) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  router.use(createAuthentication(sessions, config).requireAuth);
  router.use(createDiscountAdminRouter(db, config, options));
  router.param('id', (req, res, next, raw) => {
    const id = parseProductId(raw);
    if (!id) return res.status(400).json({ error: 'Invalid identifier.' });
    res.locals.id = id;
    next();
  });

  // Sales managers see only what they can price, never removed inventory or PM-only details.
  router.get('/pricing', requireRoles('SALES_MANAGER'), async (_req, res) => {
    res.json(await db.product.findMany({ where: { listingState: { in: PRICEABLE_STATES } },
      select: pricingSelect, orderBy: [{ listingState: 'asc' }, { name: 'asc' }, { id: 'asc' }] }));
  });

  // Newly added inventory stays private until a sales manager sets its first price.
  // previousPrice is the price the editor saw, so concurrent edits fail instead of overwriting.
  router.put('/products/:id/price', requireRoles('SALES_MANAGER'), async (req, res) => {
    const body = req.body ?? {};
    const { price, previousPrice } = body;
    if (typeof body !== 'object' || Object.keys(body).some(key => !['price', 'previousPrice'].includes(key)) ||
        !validPrice(price)) {
      return res.status(400).json({ error: 'Enter a positive price in TRY with at most two decimal places.' });
    }
    if (!validAmount(previousPrice)) {
      return res.status(400).json({ error: 'Refresh the product list and try again.' });
    }
    const activeDiscount = await db.campaignItem.findFirst({
      where: { productId: res.locals.id, endedAt: null },
      select: { campaignId: true },
    });
    if (activeDiscount) {
      return res.status(409).json({
        code: 'PRODUCT_IN_ACTIVE_CAMPAIGN',
        error: 'This product is in an active discount campaign. End the campaign before changing its price.',
        campaignId: activeDiscount.campaignId,
      });
    }
    const where = { id: res.locals.id, listingState: { in: PRICEABLE_STATES }, price: previousPrice };
    const result = await db.product.updateMany({ where, data: { price, listingState: 'listed' } });
    const current = await db.product.findUnique({ where: { id: res.locals.id }, select: pricingSelect });
    if (result.count) return res.json(current);
    if (!current) return res.status(404).json({ error: 'Product not found.' });
    if (current.listingState === 'removed') {
      return res.status(409).json({ error: 'This product was removed and cannot be priced.', code: 'PRODUCT_REMOVED' });
    }
    res.status(409).json({ error: 'Another manager changed this price. Review the current price and try again.',
      code: 'PRICE_CONFLICT', product: current });
  });

  router.use(requireRoles('PRODUCT_MANAGER'));
  router.get('/products', async (_req, res) => {
    res.json(await db.product.findMany({ where: { listingState: { not: 'removed' } },
      include: { category: true }, orderBy: { name: 'asc' } }));
  });
  router.post('/categories', async (req, res) => {
    if (!validText(req.body?.name)) return res.status(400).json({ error: 'Enter a category name.' });
    const name = req.body.name.trim();
    const restored = await db.category.updateMany({ where: { name, removed: true }, data: { removed: false } });
    if (restored.count) return res.status(201).json(await db.category.findUnique({ where: { name } }));
    res.status(201).json(await db.category.create({ data: { name } }));
  });
  router.delete('/categories/:id', async (_req, res) => {
    const result = await db.$transaction(tx => tx.category.updateMany({ where: { id: res.locals.id, removed: false,
      products: { none: { listingState: { not: 'removed' } } } }, data: { removed: true } }), { isolationLevel: 'Serializable' });
    if (!result.count) return res.status(409).json({ error: 'Remove products from this category first.' });
    res.sendStatus(204);
  });
  router.post('/products', async (req, res) => {
    const data = req.body ?? {};
    if (Object.keys(data).some(key => ![...textFields, 'categoryId', 'stockQuantity'].includes(key)) ||
        !textFields.every(key => validText(data[key])) || !validStock(data.stockQuantity) ||
        !Number.isSafeInteger(data.categoryId) || data.categoryId <= 0 || data.categoryId > 2147483647) {
      return res.status(400).json({ error: 'Supply all product details, a category and a valid stock quantity.' });
    }
    const product = await db.$transaction(async tx => {
      // Lock the category against concurrent removal before inserting inventory.
      await tx.category.update({ where: { id: data.categoryId, removed: false }, data: { removed: false } });
      return tx.product.create({ data: {
        ...Object.fromEntries(textFields.map(key => [key, data[key].trim()])),
        categoryId: data.categoryId, stockQuantity: data.stockQuantity, price: '0.00', listingState: 'awaiting_price',
      } });
    }, { isolationLevel: 'Serializable' });
    res.status(201).json(product);
  });
  router.patch('/products/:id/stock', async (req, res) => {
    const { stockQuantity, previousQuantity } = req.body ?? {};
    if (![stockQuantity, previousQuantity].every(validStock)) return res.status(400).json({ error: 'Invalid stock quantity.' });
    const result = await db.product.updateMany({ where: { id: res.locals.id, stockQuantity: previousQuantity,
      listingState: { not: 'removed' } }, data: { stockQuantity } });
    if (!result.count) return res.status(409).json({ error: 'Stock changed. Refresh and try again.' });
    res.sendStatus(204);
  });
  router.delete('/products/:id', async (_req, res) => {
    // Preserve foreign keys and purchase snapshots for customers who already bought this item.
    await db.product.update({ where: { id: res.locals.id }, data: { listingState: 'removed' } });
    res.sendStatus(204);
  });
  router.get('/invoices/:id', async (_req, res) => {
    const order = await db.order.findUniqueOrThrow({ where: { id: res.locals.id }, include: invoiceOrderInclude });
    const { pdf } = await createInvoiceDocuments(order);
    res.type('pdf').send(pdf);
  });
  router.use((error, req, res, next) => {
    if (error.code === 'P2034') return res.status(409).json({ error: 'Catalog changed. Refresh and try again.' });
    if (error.code === 'P2025') return res.status(404).json({ error: 'Record not found.' });
    if (error.code === 'P2002') return res.status(409).json({ error: 'This name or serial number is already in use.' });
    if (error.code === 'P2003') return res.status(409).json({ error: 'Check the category. Only empty categories can be deleted.' });
    next(error);
  });
  return router;
}
