import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { createSessionService } from './sessions.js';
import { requireRoles } from './authorization.js';
import {
  listDeliveries,
  updateDeliveryStatus,
  DeliveryError,
} from './deliveryService.js';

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

  router.patch('/:orderId/status', async (req, res) => {
    const rawId = req.params.orderId;

    if (!/^[1-9]\d{0,9}$/.test(rawId) ||
        Number(rawId) > 2147483647) {
      return res.status(404).json({
        error: 'Order not found.',
      });
    }

    try {
      const result = await updateDeliveryStatus(
        db, Number(rawId), req.body
      );
      return res.json(result);
    } catch (error) {
      if (error instanceof DeliveryError) {
        return res.status(error.status).json({
          error: error.message,
          code: error.code,
        });
      }

      return res.status(503).json({
        error: 'Delivery update is temporarily unavailable.',
      });
    }
  });

  return router;
}
