import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { createSessionService } from './sessions.js';
import { applyCampaignWithNotifications } from './notificationIntegrations.js';
import { endCampaign, listCampaigns } from './campaignService.js';
import { campaignErrorResponse, parseCampaignId } from './campaignHttp.js';

export function createDiscountAdminRouter(db, config, { notificationWake } = {}) {
  const router = Router();
  const { requireAuth } = createAuthentication(createSessionService(db, { ttlSeconds: config.ttlSeconds }), config);
  const sales = [requireAuth, requireRoles('SALES_MANAGER')];

  router.get('/discounts', ...sales, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await listCampaigns(db));
  });

  router.post('/discounts', ...sales, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const existing = typeof req.body?.idempotencyKey === 'string'
      ? await db.campaign.findUnique({ where: { idempotencyKey: req.body.idempotencyKey.toLowerCase() }, select: { id: true } })
      : null;
    try {
      const campaign = await applyCampaignWithNotifications(db, req.body, { wake: notificationWake });
      res.status(existing ? 200 : 201).json(campaign);
    } catch (error) {
      const mapped = campaignErrorResponse(error);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error('Discount apply failed.');
      return res.status(503).json({ error: 'Discounts are temporarily unavailable. Please retry.' });
    }
  });

  router.post('/discounts/:campaignId/end', ...sales, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const campaignId = parseCampaignId(req.params.campaignId);
    if (!campaignId || Object.keys(req.body ?? {}).length) {
      return res.status(400).json({ error: 'Provide a valid campaign ID.' });
    }
    try {
      res.json(await endCampaign(db, { campaignId }));
    } catch (error) {
      const mapped = campaignErrorResponse(error);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error('Discount end failed.');
      return res.status(503).json({ error: 'Discounts are temporarily unavailable. Please retry.' });
    }
  });

  return router;
}