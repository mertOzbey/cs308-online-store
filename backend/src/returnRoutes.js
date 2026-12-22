import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { createSessionService } from './sessions.js';
import { requireRoles } from './authorization.js';
import { ReturnError, validId, createReturn, listCustomerReturns, listSalesReturns, changeReturn } from './returnService.js';

export function createReturnRouter(db, config) {
  const router = Router();
  const { requireAuth } = createAuthentication(createSessionService(db, { ttlSeconds: config.ttlSeconds }), config);
  const customer = [requireAuth, requireRoles('CUSTOMER')];
  const sales = [requireAuth, requireRoles('SALES_MANAGER')];
  const handle = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); } catch (error) {
      if (error instanceof ReturnError) return res.status(error.status).json({ code: error.code, error: error.message });
      return res.status(503).json({ error: 'Returns are temporarily unavailable. Please retry.' });
    }
  };
  const id = raw => {
    if (!/^[1-9]\d{0,9}$/.test(raw) || !validId(Number(raw))) throw new ReturnError(404, 'NOT_FOUND', 'Resource not found.');
    return Number(raw);
  };
  router.get('/orders/:orderId/returns', ...customer, handle(async (req,res) => res.json(await listCustomerReturns(db, req.user.id, id(req.params.orderId)))));
  router.post('/orders/:orderId/returns', ...customer, handle(async (req,res) => {
    const result = await createReturn(db, req.user.id, id(req.params.orderId), req.body);
    res.status(result.replay ? 200 : 201).json(result.request);
  }));
  router.get('/sales/returns', ...sales, handle(async (req,res) => res.json(await listSalesReturns(db, req.query.status))));
  router.patch('/sales/returns/:id/decision', ...sales, handle(async (req,res) => res.json(await changeReturn(db, id(req.params.id), req.user.id, 'decision', req.body))));
  router.post('/sales/returns/:id/receive', ...sales, handle(async (req,res) => res.json(await changeReturn(db, id(req.params.id), req.user.id, 'receive'))));
  return router;
}
