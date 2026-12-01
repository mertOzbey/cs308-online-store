import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { parseProductId } from './reviewRoutes.js';
import { createSessionService } from './sessions.js';

// SCRUM-101: product managers review pending comments (SCRUM-97). The public list
// (GET /api/products/:id/comments) is a separate query that returns approved comments only.
// Moderation changes Comment.status only, so ratings and their average are untouched.

const DECISIONS = { approve: 'approved', reject: 'rejected' };

const QUEUE_SELECT = {
  id: true, text: true, status: true, createdAt: true,
  product: { select: { id: true, name: true, model: true } },
};

export function createModerationRouter(db, config) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const { requireAuth } = createAuthentication(sessions, config);

  // The role check runs on the server for every moderation route.
  router.use(requireAuth, requireRoles('PRODUCT_MANAGER'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Oldest first, so comments are reviewed in the order customers sent them.
  router.get('/comments', async (req, res) => {
    const comments = await db.comment.findMany({
      where: { status: 'pending' },
      select: QUEUE_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    res.json(comments);
  });

  for (const [action, status] of Object.entries(DECISIONS)) {
    router.post(`/comments/:commentId/${action}`, async (req, res) => {
      const id = parseProductId(req.params.commentId); // same positive 32-bit id rule
      if (!id) return res.status(404).json({ error: 'Comment not found.' });

      // Only a pending comment can be decided; the condition makes concurrent decisions safe.
      const { count } = await db.comment.updateMany({ where: { id, status: 'pending' }, data: { status } });
      if (count === 0) {
        const existing = await db.comment.findUnique({ where: { id }, select: { status: true } });
        if (!existing) return res.status(404).json({ error: 'Comment not found.' });
        return res.status(409).json({ error: `Comment is already ${existing.status}.` });
      }
      res.json(await db.comment.findUnique({ where: { id }, select: QUEUE_SELECT }));
    });
  }

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    if (error.type?.startsWith('entity.')) return res.status(400).json({ error: 'Request body must be valid JSON.' });
    console.error('Comment moderation request failed.');
    res.status(503).json({ error: 'Comment moderation is temporarily unavailable.' });
  });
  return router;
}
