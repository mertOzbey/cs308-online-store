export class SupportError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const failSupport = (status, code, message) => { throw new SupportError(status, code, message); };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function supportInput(body, keys) {
  if (!body || Array.isArray(body) || typeof body !== 'object' ||
      Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) {
    failSupport(400, 'INVALID_INPUT', 'Provide only the documented fields.');
  }
  return body;
}
export function supportUuid(value) {
  if (typeof value !== 'string' || value.length !== 36 || !uuid.test(value)) {
    failSupport(400, 'INVALID_INPUT', 'A valid UUID is required.');
  }
  return value.toLowerCase();
}
export function supportInteger(value, { zero = false, max = 2147483647 } = {}) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value) ||
      !Number.isSafeInteger(Number(value)) || Number(value) < (zero ? 0 : 1) || Number(value) > max) {
    failSupport(400, 'INVALID_INPUT', 'Invalid identifier or cursor.');
  }
  return Number(value);
}
export function supportPage(query) {
  if (Object.keys(query).some(key => !['after', 'limit'].includes(key))) {
    failSupport(400, 'INVALID_INPUT', 'Unsupported pagination field.');
  }
  return {
    after: supportInteger(query.after ?? '0', { zero: true }),
    limit: supportInteger(query.limit ?? '50', { max: 100 }),
  };
}
export async function validateSupportActor(db, actor) {
  if (actor.kind === 'GUEST') {
    const guest = await db.supportGuest.findFirst({
      where: { tokenHash: actor.tokenHash, revokedAt: null, expiresAt: { gt: new Date() } }, select: { tokenHash: true },
    });
    if (!guest) failSupport(401, 'SUPPORT_IDENTITY_EXPIRED', 'Your support identity has expired.');
    return;
  }
  const user = await db.user.findUnique({ where: { id: actor.id }, select: { role: true } });
  if (!user || user.role !== actor.kind || !['CUSTOMER', 'SUPPORT_AGENT'].includes(user.role)) {
    failSupport(403, 'SUPPORT_ROLE_REQUIRED', 'This account cannot access support.');
  }
}
export function supportOwnerFilter(actor) {
  return actor.kind === 'GUEST' ? { ownerType: 'GUEST', guestHash: actor.tokenHash } :
    { ownerType: 'CUSTOMER', customerId: actor.id };
}
export const conversationDto = row => ({
  id: row.id, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt,
  claimedAt: row.claimedAt, closedAt: row.closedAt, lastSequence: row.nextSequence,
});
// History, acknowledgements and SSE share a metadata-only projection.
const attachmentFields = { id: true, contentType: true, size: true };
const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf', 'video/mp4': 'mp4' };
function attachmentDto({ id, contentType, size }) {
  return { id, name: 'attachment-' + id + '.' + extensions[contentType], contentType, size };
}
export const messageDto = row => ({
  sequence: row.sequence, sender: row.sender, clientMessageId: row.clientMessageId,
  body: row.body, createdAt: row.createdAt,
  ...(row.attachment && { attachment: attachmentDto(row.attachment) }),
});

// Actor must come from supportIdentity.
export async function requireSupportMembership(db, actor, conversationId) {
  await validateSupportActor(db, actor);
  const where = actor.kind === 'SUPPORT_AGENT' ? { agentId: actor.id } : supportOwnerFilter(actor);
  const row = await db.supportConversation.findFirst({ where: { id: conversationId, ...where } });
  if (!row) failSupport(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
  return row;
}

async function queueEvent(tx, conversation) {
  // This lock orders queue events by commit, avoiding an autoincrement cursor skipping a late commit.
  const cursor = await tx.supportQueueCursor.update({ where: { id: 1 }, data: { sequence: { increment: 1 } } });
  await tx.supportQueueEvent.create({
    data: { id: cursor.sequence, conversationId: conversation.id, status: conversation.status },
  });
}

export async function startSupportConversation(db, actor, input) {
  await validateSupportActor(db, actor);
  if (actor.kind === 'SUPPORT_AGENT') failSupport(403, 'CUSTOMER_REQUIRED', 'Only customers or guests can start a conversation.');
  const clientConversationId = supportUuid(supportInput(input, ['clientConversationId']).clientConversationId);
  const where = { ...supportOwnerFilter(actor), clientConversationId };
  const existing = await db.supportConversation.findFirst({ where });
  if (existing) return { created: false, conversation: conversationDto(existing) };
  try {
    const conversation = await db.$transaction(async tx => {
      const row = await tx.supportConversation.create({ data: { ...where } });
      await queueEvent(tx, row);
      return row;
    });
    return { created: true, conversation: conversationDto(conversation) };
  } catch (error) {
    if (error.code !== 'P2002') throw error;
    const row = await db.supportConversation.findFirst({ where });
    if (!row) throw error;
    return { created: false, conversation: conversationDto(row) };
  }
}
export async function listSupportConversations(db, actor, { after, limit }, queue = false) {
  await validateSupportActor(db, actor);
  if (queue && actor.kind !== 'SUPPORT_AGENT') failSupport(403, 'SUPPORT_AGENT_REQUIRED', 'Support agent access required.');
  const where = queue ? { status: 'waiting' } :
    actor.kind === 'SUPPORT_AGENT' ? { agentId: actor.id } : supportOwnerFilter(actor);
  const rows = await db.supportConversation.findMany({
    where: { ...where, id: { gt: after } }, orderBy: { id: 'asc' }, take: limit + 1,
  });
  // Queue DTO deliberately excludes owner identity, message body and customer profile.
  const page = rows.slice(0, limit);
  return {
    conversations: page.map(row => queue ? {
      id: row.id, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt,
    } : conversationDto(row)),
    nextAfter: page.at(-1)?.id ?? after, hasMore: rows.length > limit,
  };
}

export async function claimSupportConversation(db, actor, id) {
  await validateSupportActor(db, actor);
  if (actor.kind !== 'SUPPORT_AGENT') failSupport(403, 'SUPPORT_AGENT_REQUIRED', 'Support agent access required.');
  return db.$transaction(async tx => {
    const { count } = await tx.supportConversation.updateMany({
      where: { id, status: 'waiting', agentId: null },
      data: { status: 'claimed', agentId: actor.id, claimedAt: new Date() },
    });
    if (!count) failSupport(409, 'CLAIM_CONFLICT', 'This conversation is no longer waiting.');
    const row = await tx.supportConversation.findUniqueOrThrow({ where: { id } });
    await queueEvent(tx, row);
    return conversationDto(row);
  });
}

export async function closeSupportConversation(db, actor, id) {
  return db.$transaction(async tx => {
    const row = await requireSupportMembership(tx, actor, id);
    if (row.status === 'closed') return conversationDto(row);
    const { count } = await tx.supportConversation.updateMany({
      where: { id, status: { not: 'closed' } }, data: { status: 'closed', closedAt: new Date() },
    });
    const closed = await tx.supportConversation.findUniqueOrThrow({ where: { id } });
    if (count) await queueEvent(tx, closed);
    return conversationDto(closed);
  });
}

async function saveAttachment(tx, actor, messageId, file) {
  const uploader = actor.kind === 'GUEST' ? 'guest:' + actor.tokenHash : 'account:' + actor.id;
  // Conversation locks alone do not cover simultaneous uploads to different chats.
  // A transaction-scoped lock serializes the rolling allowance across server processes.
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${uploader}, 0))`;
  const usage = await tx.supportAttachment.aggregate({
    where: { uploader, createdAt: { gt: new Date(Date.now() - 3600000) } },
    _count: { _all: true }, _sum: { size: true },
  });
  if (usage._count._all >= 12 || (usage._sum.size ?? 0) + file.size > 20 * 1024 * 1024) {
    failSupport(429, 'UPLOAD_QUOTA', 'The hourly allowance is 12 files and 20 MiB. Please try again later.');
  }
  return tx.supportAttachment.create({
    data: { ...file, messageId, uploader }, select: attachmentFields,
  });
}

export async function readSupportAttachment(db, actor, conversationId, id) {
  const conversation = await requireSupportMembership(db, actor, conversationId);
  if (conversation.status === 'closed') failSupport(409, 'CONVERSATION_CLOSED', 'This conversation is closed.');
  const file = await db.supportAttachment.findFirst({
    where: { id, message: { conversationId } }, select: { ...attachmentFields, content: true },
  });
  if (!file) failSupport(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
  const bytes = Buffer.from(file.content, 'base64');
  if (bytes.length !== file.size) throw new Error('Attachment size mismatch.');
  return { ...attachmentDto(file), bytes };
}

export async function sendSupportMessage(db, actor, id, input, { attachment, afterAppend } = {}) {
  const { clientMessageId, body } = supportInput(input, ['clientMessageId', 'body']);
  const key = supportUuid(clientMessageId);
  const fileOnly = attachment && body === '';
  if (typeof body !== 'string' || body.length > 8000 || (!fileOnly && !body.trim()) ||
      !body.isWellFormed() || [...body].length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(body)) {
    failSupport(400, 'INVALID_MESSAGE', 'Enter 1 to 4000 characters of plain text.');
  }
  return db.$transaction(async tx => {
    await requireSupportMembership(tx, actor, id);
    // All writes, including close, serialize on this row before looking for a replay.
    const row = await tx.supportConversation.update({
      where: { id }, data: { nextSequence: { increment: 0 } },
    });
    const sender = actor.kind === 'SUPPORT_AGENT' ? 'agent' : 'owner';
    const existing = await tx.supportMessage.findUnique({
      where: { conversationId_sender_clientMessageId: { conversationId: id, sender, clientMessageId: key } },
      include: { attachment: { select: { ...attachmentFields, fingerprint: true } } },
    });
    if (existing) {
      if (existing.body !== body || existing.attachment?.fingerprint !== attachment?.fingerprint) {
        failSupport(409, 'MESSAGE_KEY_CONFLICT', 'This message key was used with different content.');
      }
      return messageDto(existing);
    }
    if (row.status === 'closed') failSupport(409, 'CONVERSATION_CLOSED', 'This conversation is closed.');
    const updated = await tx.supportConversation.update({
      where: { id }, data: { nextSequence: { increment: 1 } },
    });
    const message = await tx.supportMessage.create({
      data: { conversationId: id, sequence: updated.nextSequence, sender, clientMessageId: key, body },
    });
    if (attachment) message.attachment = await saveAttachment(tx, actor, message.id, attachment);
    // A cancellation or hook failure also rolls back the file and sequence.
    await afterAppend?.(tx, { id: message.id, conversationId: id, sequence: message.sequence });
    return messageDto(message);
  });
}
export async function supportHistory(db, actor, id, { after, limit }) {
  const conversation = await requireSupportMembership(db, actor, id);
  const rows = await db.supportMessage.findMany({
    include: { attachment: { select: attachmentFields } },
    where: { conversationId: id, sequence: { gt: after } }, orderBy: { sequence: 'asc' }, take: limit + 1,
  });
  const page = rows.slice(0, limit);
  return {
    conversation: conversationDto(conversation), messages: page.map(messageDto),
    nextAfter: page.at(-1)?.sequence ?? after, hasMore: rows.length > limit,
  };
}
export async function supportQueueEvents(db, actor, { after, limit }) {
  await validateSupportActor(db, actor);
  if (actor.kind !== 'SUPPORT_AGENT') failSupport(403, 'SUPPORT_AGENT_REQUIRED', 'Support agent access required.');
  const rows = await db.supportQueueEvent.findMany({
    where: { id: { gt: after } }, orderBy: { id: 'asc' }, take: limit,
    select: { id: true, conversationId: true, status: true, createdAt: true },
  });
  return rows;
}
