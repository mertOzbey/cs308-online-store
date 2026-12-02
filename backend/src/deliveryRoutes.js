import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { createSessionService } from './sessions.js';
import { requireRoles } from './authorization.js';
import { listDeliveries } from './deliveryService.js';

export function createDeliveryRouter(db, config) {
  const router = Router();

  const sessions = createSessionService(db, {
    ttlSeconds: config.ttlSeconds,
  });

  const { requireAuth } = createAuthentication(
    sessions, config
  );

  router.use(requireAuth);
  router.use(requireRoles('PRODUCT_MANAGER'));

  router.get('/', async (req, res) => {
    try {
      const deliveries = await listDeliveries(db);
      return res.json(deliveries);
    } catch {
      return res.status(503).json({
        error: 'Deliveries are temporarily unavailable.',
      });
    }
  });

  return router;
}
