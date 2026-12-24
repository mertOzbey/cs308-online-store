import { Router } from 'express';
import { createAuthentication } from './authentication.js';
import { requireRoles } from './authorization.js';
import { canReviewProduct } from './reviewEligibility.js';
import { createSessionService } from './sessions.js';
import { attachStorefrontDiscounts } from './storefrontPricing.js';

// SCRUM-97: rating and comment submission, plus the public product reads that use them.
// Ratings count toward the average immediately; comments stay hidden until approved (SCRUM-101).

export const MAX_COMMENT_LENGTH = 2000;
const MAX_ID = 2147483647;
const REVIEW_FIELDS = ['rating', 'comment'];

export class ReviewInputError extends Error {}

export function parseProductId(raw) {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw) || Number(raw) > MAX_ID) return null;
  return Number(raw);
}

// `fields` lists what a route accepts, so separate rating-only and comment-only clients are supported.
export function parseReviewInput(body, fields = REVIEW_FIELDS) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ReviewInputError('Send a JSON object.');
  }
  const unknown = Object.keys(body).filter((key) => !fields.includes(key));
  if (unknown.length) throw new ReviewInputError(`Unknown field: ${unknown[0]}.`);

  const input = {};
  if (body.rating !== undefined) {
    if (!Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) {
      throw new ReviewInputError('rating must be an integer from 1 to 5.');
    }
    input.rating = body.rating;
  }
  if (body.comment !== undefined) {
    const text = typeof body.comment === 'string' ? body.comment.trim() : '';
    if (!text || text.length > MAX_COMMENT_LENGTH || !text.isWellFormed()) {
      throw new ReviewInputError(`comment must be text of 1 to ${MAX_COMMENT_LENGTH} characters.`);
    }
    input.comment = text;
  }
  if (input.rating === undefined && input.comment === undefined) {
    throw new ReviewInputError(`Send ${fields.join(' or ')}.`);
  }
  return input;
}

const roundAverage = (value) => (value === null ? null : Math.round(value * 100) / 100);

// Computed from the current Rating rows on every read: a changed rating replaces the old one.
export async function ratingSummaries(db, productIds) {
  const summaries = new Map(productIds.map((id) => [id, { average: null, count: 0 }]));
  if (!productIds.length) return summaries;
  const groups = await db.rating.groupBy({
    by: ['productId'], where: { productId: { in: productIds } },
    _avg: { value: true }, _count: { _all: true },
  });
  for (const group of groups) {
    summaries.set(group.productId, { average: roundAverage(group._avg.value), count: group._count._all });
  }
  return summaries;
}

export async function withRatingSummaries(db, products) {
  const summaries = await ratingSummaries(db, products.map((product) => product.id));
  return products.map((product) => ({ ...product, ratingSummary: summaries.get(product.id) }));
}

export function createReviewRouter(db, config) {
  const router = Router();
  const sessions = createSessionService(db, { ttlSeconds: config.ttlSeconds });
  const { requireAuth } = createAuthentication(sessions, config);
  const requireCustomer = [requireAuth, requireRoles('CUSTOMER')];

  router.get('/products/:productId', async (req, res) => {
    const id = parseProductId(req.params.productId);
    const product = id && await db.product.findUnique({ where: { id, listingState: 'listed' }, include: { category: true } });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    const [withSummary] = await withRatingSummaries(db, [product]);
    const [priced] = await attachStorefrontDiscounts(db, [withSummary]);
    res.json(priced);
  });

  // Public: only approved comments, never pending or rejected text.
  router.get('/products/:productId/comments', async (req, res) => {
    const productId = parseProductId(req.params.productId);
    const product = productId && await db.product.findUnique({ where: { id: productId, listingState: 'listed' }, select: { id: true } });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    const comments = await db.comment.findMany({
      where: { productId, status: 'approved' },
      select: { id: true, text: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    res.json(comments);
  });

  function submission(fields) {
    return async (req, res) => {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(404).json({ error: 'Product not found.' });
      let input;
      try {
        input = parseReviewInput(req.body, fields);
      } catch (error) {
        if (error instanceof ReviewInputError) return res.status(400).json({ error: error.message });
        throw error;
      }
      const result = await saveReview(db, req.user.id, productId, input);
      res.status(result.status).json(result.body);
    };
  }
  router.post('/products/:productId/reviews', requireCustomer, submission(REVIEW_FIELDS));
  router.post('/products/:productId/ratings', requireCustomer, submission(['rating']));
  router.post('/products/:productId/comments', requireCustomer, submission(['comment']));

  // Body-parser errors reach every router mounted on /api; answer only for review paths.
  const reviewPath = /^\/products\/[^/]+\/(reviews|ratings|comments)\/?$/;
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type?.startsWith('entity.')) {
      if (!reviewPath.test(req.path)) return next(error);
      if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    console.error('Product review request failed.');
    res.status(503).json({ error: 'Product reviews are temporarily unavailable.' });
  });
  return router;
}

// Eligibility, the writes and the returned average share one transaction.
export async function saveReview(db, customerId, productId, input) {
  const write = (tx) => writeReview(tx, customerId, productId, input);
  try {
    return await db.$transaction(write);
  } catch (error) {
    // Two first ratings from the same customer can race on the unique key; the retry updates.
    if (error.code !== 'P2002') throw error;
    return db.$transaction(write);
  }
}

async function writeReview(tx, customerId, productId, input) {
  const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } });
  if (!product) return { status: 404, body: { error: 'Product not found.' } };
  if (!(await canReviewProduct(tx, customerId, productId))) {
    return { status: 403, body: { error: 'You can review only products delivered to you.' } };
  }
  let rating = null;
  let comment = null;
  if (input.rating !== undefined) {
    const saved = await tx.rating.upsert({
      where: { customerId_productId: { customerId, productId } },
      create: { customerId, productId, value: input.rating },
      update: { value: input.rating },
      select: { value: true },
    });
    rating = saved.value;
  }
  if (input.comment !== undefined) {
    comment = await tx.comment.create({
      data: { customerId, productId, text: input.comment, status: 'pending' },
      select: { id: true, status: true },
    });
  }
  const summaries = await ratingSummaries(tx, [productId]);
  return {
    status: comment ? 201 : 200,
    body: { productId, rating, comment, ratingSummary: summaries.get(productId) },
  };
}
