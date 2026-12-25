import { SupportError, failSupport, supportHistory, supportQueueEvents } from './supportService.js';

// Each poll observes committed database rows. No event bus is needed across processes.
export function createSupportStreams(db, identity, { pollMs = 500, maxDurationMs = 900000 } = {}) {
  const active = new Set();
  let stopped = false;
  function terminate(stream, event) {
    if (stream.closed) return;
    stream.closed = true;
    clearTimeout(stream.timer);
    active.delete(stream);
    if (!stream.res.destroyed) {
      stream.res.end(`event: ${event}\ndata: {}\n\n`);
    }
  }
  function write(stream, event, data, id) {
    if (stream.closed) return;
    const frame = (id === undefined ? '' : `id: ${id}\n`) + `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (!stream.res.write(frame)) terminate(stream, 'reconnect');
  }
  async function open(req, res, initial, { conversationId, after }) {
    if (stopped) failSupport(503, 'SUPPORT_SHUTTING_DOWN', 'Support is restarting.');
    if (active.size >= 100 || [...active].filter(s => s.key === initial.streamKey).length >= 2) {
      failSupport(429, 'STREAM_LIMIT', 'Too many live support connections.');
    }
    // Authorize before committing SSE response headers.
    if (conversationId) await supportHistory(db, initial.actor, conversationId, { after, limit: 1 });
    else await supportQueueEvents(db, initial.actor, { after, limit: 1 });
    if (stopped) failSupport(503, 'SUPPORT_SHUTTING_DOWN', 'Support is restarting.');
    if (active.size >= 100 || [...active].filter(s => s.key === initial.streamKey).length >= 2) {
      failSupport(429, 'STREAM_LIMIT', 'Too many live support connections.');
    }
    const stream = {
      res, key: initial.streamKey, actor: initial.actor, cursor: after, closed: false,
      deadline: Date.now() + maxDurationMs, lastHeartbeat: Date.now(),
    };
    active.add(stream);
    res.status(200).set({
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no', Connection: 'keep-alive',
    });
    res.flushHeaders();
    req.on('close', () => terminate(stream, 'disconnected'));

    async function poll() {
      if (stream.closed) return;
      try {
        if (Date.now() >= stream.deadline) return terminate(stream, 'reconnect');
        const current = await identity.resolve(req);
        if (current.streamKey !== stream.key || current.actor.kind !== stream.actor.kind) {
          return terminate(stream, 'authorization-ended');
        }
        if (conversationId) {
          const page = await supportHistory(db, current.actor, conversationId, { after: stream.cursor, limit: 50 });
          const state = JSON.stringify(page.conversation);
          if (state !== stream.state) {
            write(stream, 'conversation', page.conversation);
            stream.state = state;
          }
          for (const message of page.messages) {
            if (stream.closed) break;
            write(stream, 'message', message, message.sequence);
            stream.cursor = message.sequence;
          }
          if (page.conversation.status === 'closed' && !page.hasMore) return terminate(stream, 'closed');
        } else {
          for (const event of await supportQueueEvents(db, current.actor, { after: stream.cursor, limit: 50 })) {
            if (stream.closed) break;
            write(stream, 'queue', event, event.id);
            stream.cursor = event.id;
          }
        }
        if (!stream.closed && Date.now() - stream.lastHeartbeat >= 10000) {
          if (!res.write(': heartbeat\n\n')) return terminate(stream, 'reconnect');
          stream.lastHeartbeat = Date.now();
        }
      } catch (error) {
        return terminate(stream, error instanceof SupportError ? 'authorization-ended' : 'unavailable');
      }
      if (!stream.closed) {
        stream.timer = setTimeout(poll, pollMs);
        stream.timer.unref();
      }
    }
    void poll();
  }
  return {
    open,
    closeIdentities(keys) {
      for (const stream of active) if (keys.includes(stream.key)) terminate(stream, 'authorization-ended');
    },
    close() {
      stopped = true;
      for (const stream of active) terminate(stream, 'shutdown');
    },
  };
}
