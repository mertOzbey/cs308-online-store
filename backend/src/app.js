import { createCatalogAdminRouter } from './catalogAdminRoutes.js';
import express from 'express';
import { createFavoritesRouter } from './favoritesRoutes.js';
import { createDeliveryRouter } from './deliveryRoutes.js';
import { parseCartItems, validateCartStock } from './cartValidation.js';
import { ProductQueryError, parseProductQuery } from './productQuery.js';
import { readAuthConfig } from './authConfig.js';
import { createAuthRouter } from './authRoutes.js';
import { createCheckoutRouter } from './checkoutRoutes.js';
import { createModerationRouter } from './moderationRoutes.js';
import { createOrderHistoryRouter } from './orderHistoryRoutes.js';
import { createReviewRouter } from './reviewRoutes.js';
import { createSalesInvoiceRouter } from './salesInvoiceRoutes.js';
import { createSalesReportRouter } from './salesReportRoutes.js';
import { createReturnRouter } from './returnRoutes.js';
import { createConfiguredInvoiceEmailService } from './smtpConfig.js';
import { attachStorefrontDiscounts } from './storefrontPricing.js';
import { createSupportRouter } from './supportRoutes.js';

export function createApp(prisma, {
  authConfig = readAuthConfig(),
  invoiceEmailService = createConfiguredInvoiceEmailService(prisma),
  notificationWake,
  supportStreamOptions,
} = {}) {
  const app = express();
  const support = createSupportRouter(prisma, authConfig, supportStreamOptions);
  app.locals.closeSupportStreams = support.close;
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  app.use('/api/admin/catalog', createCatalogAdminRouter(prisma, authConfig, { notificationWake }));
  app.use('/api/auth', createAuthRouter(prisma, authConfig, { onIdentityChange: support.onIdentityChange }));
  app.use('/api/support', support.router);
  app.use('/api/favorites', createFavoritesRouter(prisma, authConfig));
  app.use('/api/deliveries', createDeliveryRouter(prisma, authConfig));
  app.use('/api/checkout', createCheckoutRouter(prisma, authConfig, {
    invoiceEmail: invoiceEmailService,
  }));
  app.use('/api/moderation', createModerationRouter(prisma, authConfig));
  app.use('/api/sales/invoices', createSalesInvoiceRouter(prisma, authConfig));
  app.use('/api/sales/reports', createSalesReportRouter(prisma, authConfig));
  app.use('/api', createReturnRouter(prisma, authConfig));
  app.use('/api', createReviewRouter(prisma, authConfig));
  app.use('/api', createOrderHistoryRouter(prisma, authConfig, {
    invoiceEmail: invoiceEmailService,
  }));

  app.get('/', (req, res) => {
    res.json({ message: 'CS308 backend is running' });
  });

  // Optional query parameters: q (keyword), category (id) and sort. See productQuery.js.
  app.get('/api/products', async (req, res) => {
    let args;
    try {
      args = parseProductQuery(req.query);
    } catch (error) {
      if (error instanceof ProductQueryError) return res.status(400).json({ error: error.message });
      throw error;
    }
    try {
      const products = await prisma.product.findMany({ ...args, where: { ...args.where, listingState: 'listed' } });
      res.json(await attachStorefrontDiscounts(prisma, products));
    } catch {
      console.error('Failed to retrieve products.');
      res.status(500).json({ error: 'Products could not be retrieved.' });
    }
  });

  // Every category, so the search UI can offer filters that are not on the current page.
  app.get('/api/categories', async (req, res) => {
    try {
      const categories = await prisma.category.findMany({
        where: { removed: false },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
      res.json(categories);
    } catch {
      console.error('Failed to retrieve categories.');
      res.status(500).json({ error: 'Categories could not be retrieved.' });
    }
  });

  app.post('/api/cart/validate', async (req, res) => {
    let items;
    try {
      items = parseCartItems(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const ids = items.map((item) => item.productId);
    try {
      const products = ids.length ? await prisma.product.findMany({
        where: { listingState: 'listed', id: { in: ids } },
        select: { id: true, stockQuantity: true, price: true },
      }) : [];
      return res.json(validateCartStock(items, products));
    } catch {
      console.error('Failed to validate cart stock.');
      return res.status(500).json({ error: 'Stock could not be checked. Please try again.' });
    }
  });

  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    if (res.headersSent) return res.end();
    return res.status(500).json({ error: 'Request could not be completed.' });
  });
  return app;
}
