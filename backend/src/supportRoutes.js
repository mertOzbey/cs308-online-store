import { Router } from 'express';
import { registerSupportContext } from './supportContext.js';
import { createUploadHandler } from './supportUpload.js';
import { createSupportIdentity } from './supportIdentity.js';
import { createSupportStreams } from './supportStreams.js';
import {
  SupportError, failSupport, supportInput, supportInteger, supportPage, supportUuid, readSupportAttachment,
  startSupportConversation, listSupportConversations, claimSupportConversation,
  closeSupportConversation, sendSupportMessage, requireSupportMembership, conversationDto, supportHistory,
} from './supportService.js';

function createLimiter() {
  const buckets = new Map();
  return (key, limit) => {
    const now = Date.now();
    for (const [name, entry] of buckets) if (entry.until <= now) buckets.delete(name);
    let entry = buckets.get(key);
    if (!entry) {
      if (buckets.size >= 5000) failSupport(429, 'RATE_LIMIT', 'Support is busy. Please try again later.');
      entry = { count: 0, until: now + 60000 };
      buckets.set(key, entry);
    }
    if (++entry.count > limit) failSupport(429, 'RATE_LIMIT', 'Too many requests. Please wait a minute.');
  };
}

export function createSupportRouter(db, config, streamOptions) {
  const router = Router();
  const identity = createSupportIdentity(db, config);
  const streams = createSupportStreams(db, identity, streamOptions);
  const rate = createLimiter();
  const upload = createUploadHandler();

  router.use((req, _res, next) => {
    try {
      const origin = req.get('Origin');
      if ((origin && !config.allowedOrigins.includes(origin)) ||
          (!['GET', 'HEAD'].includes(req.method) && !origin) ||
          (req.get('Sec-Fetch-Site') && !['same-origin', 'none'].includes(req.get('Sec-Fetch-Site')))) {
        failSupport(403, 'UNTRUSTED_ORIGIN', 'Request origin is not permitted.');
      }
      next();
    } catch (error) { next(error); }
  });
  router.post('/identity', async (req, res) => {
    supportInput(req.body, []);
    rate('identity:' + req.ip, 20);
    const resolved = await identity.resolve(req, { createGuest: true });
    if (resolved.cookie) res.append('Set-Cookie', resolved.cookie);
    res.json({ kind: resolved.actor.kind, expiresAt: resolved.expiresAt ?? null });
  });
  router.use(async (req, _res, next) => {
    try {
      req.support = await identity.resolve(req);
      req.support.rateKey = req.support.actor.kind === 'GUEST' ? req.support.streamKey : 'account:' + req.support.actor.id;
      rate(req.support.rateKey, 180);
      next();
    } catch (error) { next(error); }
  });

  registerSupportContext(router, db);
  router.post('/conversations', async (req, res) => {
    rate('start:' + req.support.rateKey, 10);
    const result = await startSupportConversation(db, req.support.actor, req.body);
    res.status(result.created ? 201 : 200).json(result.conversation);
  });
  router.get('/conversations', async (req, res) => {
    res.json(await listSupportConversations(db, req.support.actor, supportPage(req.query)));
  });
  router.get('/queue', async (req, res) => {
    res.json(await listSupportConversations(db, req.support.actor, supportPage(req.query), true));
  });
  router.get('/queue/events', async (req, res) => {
    const { after } = supportPage({ ...req.query, after: req.get('Last-Event-ID') ?? req.query.after });
    await streams.open(req, res, req.support, { after });
  });
  router.post('/conversations/:id/claim', async (req, res) => {
    supportInput(req.body, []);
    res.json(await claimSupportConversation(db, req.support.actor, supportInteger(req.params.id)));
  });
  router.get('/conversations/:id', async (req, res) => {
    res.json(conversationDto(await requireSupportMembership(db, req.support.actor, supportInteger(req.params.id))));
  });
  router.get('/conversations/:id/messages', async (req, res) => {
    res.json(await supportHistory(db, req.support.actor, supportInteger(req.params.id), supportPage(req.query)));
  });
  router.post('/conversations/:id/messages', async (req, res) => {
    rate('message:' + req.support.rateKey, 60);
    const id = supportInteger(req.params.id);
    const { actor } = req.support;
    supportInput(req.query, []);
    if (!req.is('multipart/form-data')) {
      return res.json(await sendSupportMessage(db, actor, id, req.body));
    }
    await requireSupportMembership(db, actor, id);
    await upload(req, res, async ({ input, attachment }) => {
      // A slow upload may outlive a session, guest cookie or role.
      const current = await identity.resolve(req);
      if (current.streamKey !== req.support.streamKey || current.actor.kind !== actor.kind) {
        failSupport(403, 'SUPPORT_ROLE_REQUIRED', 'Support access changed.');
      }
      const message = await sendSupportMessage(db, actor, id, input, {
        attachment,
        afterAppend() {
          if (res.destroyed) failSupport(400, 'UPLOAD_CANCELLED', 'Upload cancelled.');
        },
      });
      res.json(message);
    });
  });
  router.get('/conversations/:id/attachments/:attachmentId', async (req, res) => {
    supportInput(req.query, []);
    const file = await readSupportAttachment(db, req.support.actor,
      supportInteger(req.params.id), supportUuid(req.params.attachmentId));
    res.set({
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'attachment; filename="' + file.name + '"',
      'Content-Type': file.contentType, 'Content-Length': String(file.size),
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.end(file.bytes);
  });
  router.post('/conversations/:id/close', async (req, res) => {
    supportInput(req.body, []);
    res.json(await closeSupportConversation(db, req.support.actor, supportInteger(req.params.id)));
  });
  router.get('/conversations/:id/events', async (req, res) => {
    const { after } = supportPage({ ...req.query, after: req.get('Last-Event-ID') ?? req.query.after });
    await streams.open(req, res, req.support, { conversationId: supportInteger(req.params.id), after });
  });
  router.use((error, _req, res, next) => {
    if (!(error instanceof SupportError)) return next(error);
    if (error.status === 429) res.set('Retry-After', '60');
    res.status(error.status).json({ error: error.message, code: error.code });
  });
  return {
    router,
    close: streams.close,
    async onIdentityChange(req, res) {
      streams.closeIdentities(await identity.reset(req, res));
    },
  };
}
