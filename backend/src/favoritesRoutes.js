import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { parseProductId } from './reviewRoutes.js';
import { createSessionService } from './sessions.js';

export function createFavoritesRouter(db, config) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  router.use(createAuthentication(sessions, config).requireAuth, requireRoles('CUSTOMER'));

  router.get('/', async (req, res) => {
    const products = await db.product.findMany({
      where: { listingState: 'listed', favorites: { some: { customerId: req.user.id } } },
      include: { category: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    res.json(products);
  });

  router.param('productId', (req, res, next, raw) => {
    const productId = parseProductId(raw);
    if (!productId) return res.status(400).json({ error: 'Invalid product ID.' });
    res.locals.favorite = { customerId: req.user.id, productId };
    next();
  });

  router.put('/:productId', async (req, res) => {
    try {
      await db.favorite.createMany({ data: [res.locals.favorite], skipDuplicates: true });
    } catch (error) {
      if (error.code === 'P2003') return res.status(404).json({ error: 'Product not found.' });
      throw error;
    }
    res.sendStatus(204);
  });

  router.delete('/:productId', async (req, res) => {
    await db.favorite.deleteMany({ where: res.locals.favorite });
    res.sendStatus(204);
  });

  return router;
}
