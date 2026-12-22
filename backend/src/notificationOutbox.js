import { createHash } from 'node:crypto';
import { notificationMessage, notificationPayload, notificationSender } from './notificationMessage.js';

export const NOTIFICATION_MAX_ATTEMPTS = 5;
const MAX_BATCH = 50;
const LEASE_MS = 120_000;
const MIN_RETRY_MS = 30_000;

function outboxRow({ kind, dedupeKey, recipient, payload }) {
  if (typeof dedupeKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,160}$/.test(dedupeKey)) {
    throw new TypeError('Invalid notification dedupe key.');
  }
  if (typeof recipient !== 'string' || !recipient.trim() || recipient.length > 254) {
    throw new TypeError('Invalid notification recipient snapshot.');
  }
  const digest = createHash('sha256').update(dedupeKey).digest('hex');
  return {
    kind, dedupeKey, recipient, payload: notificationPayload(kind, payload),
    messageId: `<notification-${digest}@sulina.test>`,
  };
}

// Duplicate enqueues preserve the original recipient, payload and delivery state.
export async function enqueueNotifications(tx, notifications) {
  let inserted = 0;
  for (let offset = 0; offset < notifications.length; offset += 500) {
    const { count } = await tx.notificationOutbox.createMany({
      data: notifications.slice(offset, offset + 500).map(outboxRow),
      skipDuplicates: true,
    });
    inserted += count;
  }
  return inserted;
}

export async function enqueueNotification(tx, notification) {
  return await enqueueNotifications(tx, [notification]) === 1;
}

const expired = now => ({ status: 'sending', leaseUntil: { lte: now } });
const eligible = now => ({
  attemptCount: { lt: NOTIFICATION_MAX_ATTEMPTS },
  OR: [
    { status: 'pending', nextAttemptAt: { lte: now } },
    { status: 'failed', lastError: { not: 'INVALID_NOTIFICATION' }, nextAttemptAt: { lte: now } },
    expired(now),
  ],
});

async function expireFinalAttempts(store, now, limit) {
  const where = { ...expired(now), attemptCount: { gte: NOTIFICATION_MAX_ATTEMPTS } };
  const rows = await store.findMany({ where, select: { id: true }, orderBy: { leaseUntil: 'asc' }, take: limit });
  if (rows.length) {
    await store.updateMany({
      where: { ...where, id: { in: rows.map(row => row.id) } },
      data: { status: 'failed', leaseUntil: null, lastError: 'SMTP_OUTCOME_UNKNOWN' },
    });
  }
}

async function claim(store, row, now) {
  const attempt = row.attemptCount + 1;
  const { count } = await store.updateMany({
    where: { ...eligible(now), id: row.id, attemptCount: row.attemptCount },
    data: {
      status: 'sending', attemptCount: attempt, lastAttemptAt: now, lastError: null,
      leaseUntil: new Date(now.getTime() + LEASE_MS),
    },
  });
  return count === 1 ? attempt : null;
}

async function deliver(transport, row, sender) {
  let message;
  try {
    message = notificationMessage(row, sender);
  } catch {
    return 'INVALID_NOTIFICATION';
  }
  try {
    const result = await transport.sendMail(message);
    return result?.accepted?.length === 1 && !result.rejected?.length ? null : 'SMTP_RECIPIENT_REJECTED';
  } catch {
    // SMTP errors can include server credentials, recipient addresses or message data.
    return 'SMTP_DELIVERY_FAILED';
  }
}

export function createNotificationDispatcher({ db, transport, from, clock = () => new Date() }) {
  const enabled = transport != null;
  if (enabled && typeof transport.sendMail !== 'function') throw new TypeError('Invalid notification transport.');
  const sender = enabled ? notificationSender(from) : null;
  const store = db.notificationOutbox;

  return Object.freeze({
    enabled,
    async dispatchBatch({ limit = 20 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) {
        throw new RangeError('Notification batch size must be between 1 and 50.');
      }
      const result = { enabled, claimed: 0, sent: 0, failed: 0, superseded: 0 };
      if (!enabled) return result;

      const now = clock();
      await expireFinalAttempts(store, now, limit);
      const rows = await store.findMany({
        where: eligible(now), orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }], take: limit,
      });
      for (const row of rows) {
        const attempt = await claim(store, row, clock());
        if (attempt === null) continue;
        result.claimed++;
        const lastError = await deliver(transport, row, sender);
        const finishedAt = clock();
        const { count } = await store.updateMany({
          // An expired claim can be replaced. Only its latest owner can record the outcome.
          where: { id: row.id, status: 'sending', attemptCount: attempt },
          data: lastError ? {
            status: 'failed', lastError, leaseUntil: null,
            nextAttemptAt: new Date(finishedAt.getTime() + MIN_RETRY_MS * 2 ** (attempt - 1)),
          } : { status: 'sent', sentAt: finishedAt, leaseUntil: null },
        });
        if (!count) result.superseded++;
        else if (lastError) result.failed++;
        else result.sent++;
      }
      return result;
    },
  });
}
