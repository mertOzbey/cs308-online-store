import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createTestApp } from './helpers/testApp.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import { createDatabaseClient, maintenanceClient } from '../src/db.js';
import { createSessionService } from '../src/sessions.js';
import { hashPassword } from '../src/passwords.js';
import { readAuthConfig } from '../src/authConfig.js';
import { hashSupportToken } from '../src/supportIdentity.js';
import {
  sendSupportMessage, requireSupportMembership,
} from '../src/supportService.js';

const { db, url } = useTestDatabase();
const config = readAuthConfig({ SESSION_TTL_SECONDS: '300' });
const password = 'Synthetic support password';
const users = {};
let app, server, origin;
before(async () => {
  const passwordHash = await hashPassword(password);
  const sessions = createSessionService(db, { ttlSeconds: 300 });
  for (const [name, role] of [
    ['buyer', 'CUSTOMER'], ['rival', 'CUSTOMER'],
    ['agent', 'SUPPORT_AGENT'], ['otherAgent', 'SUPPORT_AGENT'], ['manager', 'PRODUCT_MANAGER'],
  ]) {
    const user = await db.user.create({ data: {
      name, role, email: name.toLowerCase() + '@example.test',
      taxId: 'Demo', homeAddress: 'Demo Street', passwordHash,
    } });
    const session = await sessions.issueSession(user.id);
    users[name] = { ...user, cookie: config.cookieName + '=' + session.token };
  }
  app = createTestApp(db, { authConfig: config, supportStreamOptions: { pollMs: 20 } });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  app?.locals.closeSupportStreams();
  if (server) await new Promise(resolve => server.close(resolve));
});
const request = (path, user, method = 'GET', body, extra = {}) => fetch(origin + '/api/support' + path, {
  method, headers: {
    Origin: config.allowedOrigins[0], ...(user ? { Cookie: user.cookie } : {}),
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra,
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function guest() {
  const res = await request('/identity', null, 'POST', {});
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie()[0].split(';')[0];
  assert.match(res.headers.getSetCookie()[0], /HttpOnly/);
  assert.match(res.headers.getSetCookie()[0], /SameSite=Lax/i);
  assert.match(res.headers.getSetCookie()[0], /Max-Age=86400/i);
  return { cookie };
}
async function start(user, clientConversationId = randomUUID()) {
  const res = await request('/conversations', user, 'POST', { clientConversationId });
  assert.ok([200, 201].includes(res.status), await res.clone().text());
  return res.json();
}
const send = (id, user, body, clientMessageId = randomUUID()) =>
  request('/conversations/' + id + '/messages', user, 'POST', { clientMessageId, body });

async function live(t, path, user, headers = {}) {
  const controller = new AbortController();
  const response = await fetch(origin + '/api/support' + path, {
    headers: { Origin: config.allowedOrigins[0], Cookie: user.cookie, ...headers }, signal: controller.signal,
  });
  if (response.status !== 200) assert.fail(await response.text());
  const reader = response.body.getReader();
  const frames = [];
  const decoding = (async () => {
    let pending = '';
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        pending += decoder.decode(value, { stream: true });
        let split;
        while ((split = pending.indexOf('\n\n')) >= 0) {
          const frame = pending.slice(0, split);
          pending = pending.slice(split + 2);
          if (!frame.includes('event: ')) continue;
          const lines = Object.fromEntries(frame.split('\n').map(line => {
            const at = line.indexOf(': ');
            return [line.slice(0, at), line.slice(at + 2)];
          }));
          frames.push({ event: lines.event, id: lines.id, data: JSON.parse(lines.data) });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
  })();
  const stop = async () => { controller.abort(); await decoding; };
  t.after(stop);
  return {
    frames, stop,
    async wait(event, predicate = () => true) {
      for (let i = 0; i < 200; i++) {
        const frame = frames.find(f => f.event === event && predicate(f.data));
        if (frame) return frame;
        await delay(10);
      }
      assert.fail('Missing SSE event: ' + event);
    },
  };
}

test('two guests and two customers remain isolated, including URL guessing and staff without a claim', async () => {
  const firstGuest = await guest(), secondGuest = await guest();
  const parties = [firstGuest, secondGuest, users.buyer, users.rival];
  const conversations = await Promise.all(parties.map(p => start(p)));
  for (let i = 0; i < parties.length; i++) {
    assert.equal((await send(conversations[i].id, parties[i], 'private message ' + i)).status, 200);
    for (let j = 0; j < parties.length; j++) {
      assert.equal((await request('/conversations/' + conversations[i].id, parties[j])).status, i === j ? 200 : 404);
    }
    assert.equal((await request('/conversations/' + conversations[i].id + '/messages', users.agent)).status, 404);
  }
  assert.equal((await request('/queue', users.buyer)).status, 403);
  assert.equal((await request('/identity', users.manager, 'POST', {})).status, 403);
  const queue = await (await request('/queue', users.agent)).json();
  assert.ok(queue.conversations.length >= 4);
  for (const row of queue.conversations) {
    assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'id', 'status', 'updatedAt']);
  }
});

test('two support agents have one claim winner and the loser cannot read the conversation', async () => {
  const conversation = await start(users.buyer);
  const agents = [users.agent, users.otherAgent];
  const replies = await Promise.all(agents.map(agent =>
    request('/conversations/' + conversation.id + '/claim', agent, 'POST', {})));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  const winner = agents[replies.findIndex(r => r.status === 200)];
  const loser = agents[replies.findIndex(r => r.status === 409)];
  assert.equal((await request('/conversations/' + conversation.id, loser)).status, 404);
  assert.equal((await request('/conversations/' + conversation.id, winner)).status, 200);
  const own = await (await request('/conversations', winner)).json();
  assert.ok(own.conversations.some(c => c.id === conversation.id));
});

test('live owner and agent clients exchange committed messages, reconnect with a cursor, and survive a fresh client', async t => {
  const conversation = await start(users.buyer);
  assert.equal((await request('/conversations/' + conversation.id + '/claim', users.agent, 'POST', {})).status, 200);
  const ownerStream = await live(t, '/conversations/' + conversation.id + '/events', users.buyer);
  const agentStream = await live(t, '/conversations/' + conversation.id + '/events', users.agent);
  const secondOwnerStream = await live(t, '/conversations/' + conversation.id + '/events', users.buyer);
  assert.equal((await request('/conversations/' + conversation.id + '/events', users.buyer)).status, 429);
  await secondOwnerStream.stop();
  const first = await (await send(conversation.id, users.buyer, 'Owner says hello')).json();
  await agentStream.wait('message', m => m.sequence === first.sequence);
  const second = await (await send(conversation.id, users.agent, 'Agent reply')).json();
  await ownerStream.wait('message', m => m.sequence === second.sequence);
  await ownerStream.stop();
  await send(conversation.id, users.agent, 'Offline reply');
  const resumed = await live(t, '/conversations/' + conversation.id + '/events', users.buyer, {
    'Last-Event-ID': String(second.sequence),
  });
  const recovered = await resumed.wait('message', m => m.body === 'Offline reply');
  assert.equal(Number(recovered.id), second.sequence + 1);
  assert.equal(resumed.frames.filter(f => f.event === 'message' && f.data.sequence <= second.sequence).length, 0);

  const fresh = createDatabaseClient(url);
  t.after(() => fresh.$disconnect());
  const replay = await sendSupportMessage(fresh, { kind: 'CUSTOMER', id: users.buyer.id }, conversation.id, {
    body: first.body, clientMessageId: first.clientMessageId,
  });
  assert.equal(JSON.stringify(replay), JSON.stringify(first));
  assert.equal(await fresh.supportMessage.count({ where: { conversationId: conversation.id } }), 3);
});

test('duplicate concurrent messages return the same acknowledgement without sequence gaps and reject changed content', async () => {
  const conversation = await start(users.buyer);
  const key = randomUUID();
  const responses = await Promise.all([send(conversation.id, users.buyer, 'Exactly one', key), send(conversation.id, users.buyer, 'Exactly one', key)]);
  assert.deepEqual(responses.map(r => r.status), [200, 200]);
  assert.deepEqual(await responses[0].json(), await responses[1].json());
  assert.equal((await send(conversation.id, users.buyer, 'Different text', key)).status, 409);
  assert.equal((await (await send(conversation.id, users.buyer, 'Next')).json()).sequence, 2);
  const page = await (await request('/conversations/' + conversation.id + '/messages?after=0&limit=1', users.buyer)).json();
  assert.equal(page.messages.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextAfter, 1);
});

test('a failed message integration hook rolls back its message and sequence allocation', async () => {
  const conversation = await start(users.rival);
  const actor = { kind: 'CUSTOMER', id: users.rival.id };
  const message = { clientMessageId: randomUUID(), body: 'Hook test' };
  await assert.rejects(sendSupportMessage(db, actor, conversation.id, message, {
    afterAppend() { throw new Error('attachment metadata failure'); },
  }), /metadata failure/);
  let calls = 0;
  const first = await sendSupportMessage(db, actor, conversation.id, message, {
    afterAppend() { calls++; },
  });
  assert.equal(first.sequence, 1);
  assert.deepEqual(await sendSupportMessage(db, actor, conversation.id, message, {
    afterAppend() { assert.fail('A replay must not run the hook'); },
  }), first);
  assert.equal(calls, 1);
});

test('queue events are live and privacy safe, and transactions that roll back publish no message', async t => {
  const queue = await live(t, '/queue/events', users.agent);
  const conversation = await start(users.rival);
  const added = await queue.wait('queue', e => e.conversationId === conversation.id && e.status === 'waiting');
  assert.ok(added.id);
  await request('/conversations/' + conversation.id + '/claim', users.otherAgent, 'POST', {});
  await queue.wait('queue', e => e.conversationId === conversation.id && e.status === 'claimed');
  const stream = await live(t, '/conversations/' + conversation.id + '/events', users.rival);
  await assert.rejects(db.$transaction(async tx => {
    await tx.supportMessage.create({ data: {
      conversationId: conversation.id, sequence: 1, sender: 'owner', clientMessageId: randomUUID(), body: 'ROLLBACK',
    } });
    throw new Error('abort transaction');
  }), /abort transaction/);
  await delay(70);
  assert.equal(stream.frames.some(f => f.event === 'message'), false);
  const raw = maintenanceClient(url);
  t.after(() => raw.$disconnect());
  await send(conversation.id, users.rival, 'ENCRYPTED-MARKER');
  const stored = await raw.supportMessage.findFirst({ where: { conversationId: conversation.id } });
  assert.ok(stored.body.startsWith('enc:'));
  assert.ok(!stored.body.includes('ENCRYPTED-MARKER'));
});

test('concurrent queue producers use commit-ordered cursors', async () => {
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const first = db.$transaction(async tx => {
    const value = await tx.supportQueueCursor.update({ where: { id: 1 }, data: { sequence: { increment: 1 } } });
    started();
    await blocked;
    // Roll back the reserved sequence so a reader must not observe it.
    assert.ok(value.sequence > 0);
    throw new Error('rollback cursor');
  }).catch(error => assert.match(error.message, /rollback cursor/));
  await waiting;
  const next = start(users.buyer);
  release();
  await first;
  const conversation = await next;
  const last = await db.supportQueueEvent.findFirst({ where: { conversationId: conversation.id } });
  const cursor = await db.supportQueueCursor.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(last.id, cursor.sequence);
});

test('untrusted origins, spoofed identities, invalid lengths and excessive messages are rejected', async () => {
  const conversation = await start(users.buyer);
  assert.equal((await request('/identity', null, 'POST', {}, { Origin: 'https://untrusted.test' })).status, 403);
  assert.equal((await request('/conversations/' + conversation.id + '/events', users.buyer, 'GET', undefined, { Origin: 'https://untrusted.test' })).status, 403);
  assert.equal((await request('/conversations/' + conversation.id + '/messages', users.buyer, 'POST', {
    clientMessageId: randomUUID(), body: 'spoof', sender: 'agent', customerId: users.rival.id,
  })).status, 400);
  assert.equal((await send(conversation.id, users.buyer, 'x'.repeat(4001))).status, 400);
  assert.equal((await send(conversation.id, users.buyer, '\0')).status, 400);
  assert.equal((await request('/conversations?after=-1', users.buyer)).status, 400);
  let rateLimited = false;
  for (let i = 0; i < 65; i++) {
    if ((await send(conversation.id, users.buyer, 'Rate test')).status === 429) {
      rateLimited = true;
      break;
    }
  }
  assert.equal(rateLimited, true);
});

test('expiry and role revocation close active streams and membership fails closed', async t => {
  const visitor = await guest();
  const conversation = await start(visitor);
  const stream = await live(t, '/conversations/' + conversation.id + '/events', visitor);
  await db.supportGuest.update({
    where: { tokenHash: hashSupportToken(visitor.cookie.split('=')[1]) },
    data: { expiresAt: new Date(Date.now() - 1) },
  });
  await stream.wait('authorization-ended');
  assert.equal((await request('/conversations/' + conversation.id, visitor)).status, 401);

  const next = await start(users.rival);
  await request('/conversations/' + next.id + '/claim', users.agent, 'POST', {});
  const agentStream = await live(t, '/conversations/' + next.id + '/events', users.agent);
  await db.user.update({ where: { id: users.agent.id }, data: { role: 'CUSTOMER' } });
  await agentStream.wait('authorization-ended');
  await assert.rejects(requireSupportMembership(db, { kind: 'SUPPORT_AGENT', id: users.agent.id }, next.id), { status: 403 });
  await db.user.update({ where: { id: users.agent.id }, data: { role: 'SUPPORT_AGENT' } });
  const agentQueue = await live(t, '/queue/events', users.otherAgent);
  await db.authSession.updateMany({
    where: { userId: users.otherAgent.id },
    data: { createdAt: new Date(Date.now() - 300000), expiresAt: new Date(Date.now() - 1) },
  });
  await agentQueue.wait('authorization-ended');
});

test('close is idempotent, new messages fail, and a previously acknowledged message can still be replayed', async () => {
  const conversation = await start(users.rival);
  const message = await (await send(conversation.id, users.rival, 'Before closure')).json();
  const path = '/conversations/' + conversation.id + '/close';
  assert.equal((await request(path, users.rival, 'POST', {})).status, 200);
  assert.equal((await request(path, users.rival, 'POST', {})).status, 200);
  assert.equal((await send(conversation.id, users.rival, 'After closure')).status, 409);
  assert.deepEqual(await (await send(conversation.id, users.rival, message.body, message.clientMessageId)).json(), message);
});

test('login revokes the old guest identity and closes its stream without merging conversation history', async t => {
  const visitor = await guest();
  const old = await start(visitor);
  const stream = await live(t, '/conversations/' + old.id + '/events', visitor);
  const response = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { Origin: config.allowedOrigins[0], Cookie: visitor.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: users.rival.email, password }),
  });
  assert.equal(response.status, 200);
  await stream.wait('authorization-ended');
  assert.equal((await request('/conversations/' + old.id, visitor)).status, 401);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(config.cookieName + '=')).split(';')[0];
  const signedIn = { cookie };
  assert.equal((await request('/conversations/' + old.id, signedIn)).status, 404);
});

test('account replacement and logout close old streams and never transfer another customer history', async t => {
  const conversation = await start(users.rival);
  const stream = await live(t, '/conversations/' + conversation.id + '/events', users.rival);
  const login = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { Origin: config.allowedOrigins[0], Cookie: users.rival.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: users.buyer.email, password }),
  });
  assert.equal(login.status, 200);
  await stream.wait('authorization-ended');
  assert.equal((await request('/conversations/' + conversation.id, users.rival)).status, 401);
  const cookie = login.headers.getSetCookie().find(c => c.startsWith(config.cookieName + '=')).split(';')[0];
  assert.equal((await request('/conversations/' + conversation.id, { cookie })).status, 404);
  const own = await start({ cookie });
  const nextStream = await live(t, '/conversations/' + own.id + '/events', { cookie });
  const logout = await fetch(origin + '/api/auth/logout', {
    method: 'POST', headers: { Origin: config.allowedOrigins[0], Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(logout.status, 204);
  await nextStream.wait('authorization-ended');
  assert.equal((await request('/conversations/' + own.id, { cookie })).status, 401);
  const nextSession = await createSessionService(db, { ttlSeconds: 300 }).issueSession(users.rival.id);
  users.rival.cookie = config.cookieName + '=' + nextSession.token;
});

test('live connection lifetime is bounded and the client receives a reconnect event', async t => {
  const conversation = await start(users.rival);
  const timedApp = createTestApp(db, {
    authConfig: config, supportStreamOptions: { pollMs: 10, maxDurationMs: 30 },
  });
  const timedServer = timedApp.listen(0, '127.0.0.1');
  await once(timedServer, 'listening');
  t.after(async () => {
    timedApp.locals.closeSupportStreams();
    await new Promise(resolve => timedServer.close(resolve));
  });
  const response = await fetch('http://127.0.0.1:' + timedServer.address().port +
    '/api/support/conversations/' + conversation.id + '/events', { headers: { Cookie: users.rival.cookie } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /event: reconnect/);
});

test('shutdown terminates live clients and a new process can replay persisted messages', async t => {
  const conversation = await start(users.rival);
  await send(conversation.id, users.rival, 'Persisted across server restart');
  // The real application registry is tested separately from per-test stream disposal.
  const stream = await live(t, '/conversations/' + conversation.id + '/events', users.rival);
  app.locals.closeSupportStreams();
  await stream.wait('shutdown');
  const fresh = createDatabaseClient(url);
  t.after(() => fresh.$disconnect());
  const restartedApp = createTestApp(fresh, { authConfig: config });
  const restartedServer = restartedApp.listen(0, '127.0.0.1');
  await once(restartedServer, 'listening');
  t.after(async () => {
    restartedApp.locals.closeSupportStreams();
    await new Promise(resolve => restartedServer.close(resolve));
  });
  const reconnect = await fetch('http://127.0.0.1:' + restartedServer.address().port +
    '/api/support/conversations/' + conversation.id + '/messages?after=0', {
    headers: { Cookie: users.rival.cookie },
  });
  assert.equal(reconnect.status, 200);
  assert.equal((await reconnect.json()).messages[0].body, 'Persisted across server restart');
});
