import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { createSessionService } from './sessions.js';
import { DateRangeError, parseLocalDateRange } from './localDateRange.js';
import { ReportIntegrityError, buildSalesReport } from './salesReport.js';

// SCRUM-41: GET /api/sales/reports?from=YYYY-MM-DD&to=YYYY-MM-DD for sales managers.
export function createSalesReportRouter(db, config) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const { requireAuth } = createAuthentication(sessions, config);

  router.use(requireAuth, requireRoles('SALES_MANAGER'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (req, res) => {
    const extra = Object.keys(req.query).filter(key => key !== 'from' && key !== 'to');
    if (extra.length) {
      return res.status(400).json({ code: 'UNKNOWN_PARAMETER', error: 'Only from and to are accepted.' });
    }
    let range;
    try {
      range = parseLocalDateRange({ from: req.query.from, to: req.query.to });
    } catch (error) {
      if (error instanceof DateRangeError) return res.status(400).json({ code: error.code, error: error.message });
      throw error;
    }
    res.json(await buildSalesReport(db, range));
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.set('Cache-Control', 'no-store');
    if (error instanceof ReportIntegrityError) {
      console.error(`Sales report refused: ${error.problemCount} inconsistent record(s).`);
      return res.status(503).json({ code: error.code, error: error.message, problems: error.problems,
        problemCount: error.problemCount });
    }
    res.status(503).json({ error: 'The sales report is temporarily unavailable.' });
  });
  return router;
}
