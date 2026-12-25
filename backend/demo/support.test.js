import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { hashPassword } from '../src/passwords.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('six isolated browser identities exchange live messages, race for a claim and reconnect', async t => {
  const { buyer, rival } = await seedDemo(db);
  const passwordHash = await hashPassword(password);
  const agents = [];
  for (const name of ['support-one', 'support-two']) {
    agents.push(await db.user.create({ data: {
      name, role: 'SUPPORT_AGENT', email: name + '@example.test',
      taxId: 'Demo', homeAddress: 'Demo Street', passwordHash,
    } }));
  }
  const { origin, browser, inbox } = await startDemo(t, db);
  const people = [];
  for (const user of [null, null, buyer, rival, ...agents]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(origin + '/about');
    if (user) {
      const status = await page.evaluate(async ({ email, password }) => {
        return (await fetch('/api/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })).status;
      }, { email: user.email, password });
      assert.equal(status, 200);
    } else {
      assert.equal(await page.evaluate(async () => (await fetch('/api/support/identity', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })).status), 200);
    }
    people.push(page);
  }
  const [guest, otherGuest, customer, otherCustomer, agent, otherAgent] = people;
  async function api(page, path, method = 'GET', body) {
    return page.evaluate(async ({ path, method, body }) => {
      const res = await fetch('/api/support' + path, {
        method, ...(body === undefined ? {} : {
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
      });
      return { status: res.status, data: await res.json() };
    }, { path, method, body });
  }
  const conversation = (await api(guest, '/conversations', 'POST', { clientConversationId: randomUUID() })).data;
  for (const outsider of [otherGuest, customer, otherCustomer, agent, otherAgent]) {
    assert.equal((await api(outsider, '/conversations/' + conversation.id)).status, 404);
  }

  async function connect(page, path) {
    await page.evaluate(path => {
      window.supportEvents = [];
      window.supportSource?.close();
      window.supportSource = new EventSource('/api/support' + path);
      for (const name of ['message', 'conversation', 'queue', 'closed', 'shutdown', 'authorization-ended']) {
        window.supportSource.addEventListener(name, event => {
          window.supportEvents.push({ type: name, id: event.lastEventId, data: JSON.parse(event.data) });
          if (['closed', 'shutdown', 'authorization-ended'].includes(name)) window.supportSource.close();
        });
      }
    }, path);
    await page.waitForFunction(() => window.supportSource.readyState === EventSource.OPEN);
  }
  await connect(agent, '/queue/events');
  const claimReplies = await Promise.all([agent, otherAgent].map(page =>
    api(page, '/conversations/' + conversation.id + '/claim', 'POST', {})));
  assert.deepEqual(claimReplies.map(r => r.status).sort(), [200, 409]);
  const assigned = claimReplies[0].status === 200 ? agent : otherAgent;
  const unassigned = assigned === agent ? otherAgent : agent;
  assert.equal((await api(unassigned, '/conversations/' + conversation.id + '/messages')).status, 404);
  await agent.waitForFunction(id => window.supportEvents.some(event =>
    event.type === 'queue' && event.data.conversationId === id && event.data.status === 'claimed'), conversation.id);
  await connect(assigned, '/conversations/' + conversation.id + '/events');
  await connect(guest, '/conversations/' + conversation.id + '/events');

  const first = { clientMessageId: randomUUID(), body: 'Guest live text' };
  const ack = await api(guest, '/conversations/' + conversation.id + '/messages', 'POST', first);
  await assigned.waitForFunction(() => window.supportEvents.some(event => event.data.body === 'Guest live text'));
  assert.deepEqual(await api(guest, '/conversations/' + conversation.id + '/messages', 'POST', first), ack);
  await guest.evaluate(() => window.supportSource.close());
  const reply = await api(assigned, '/conversations/' + conversation.id + '/messages', 'POST', {
    clientMessageId: randomUUID(), body: 'Reply while offline',
  });
  await connect(guest, '/conversations/' + conversation.id + '/events?after=' + ack.data.sequence);
  await guest.waitForFunction(() => window.supportEvents.some(event => event.data.body === 'Reply while offline'));
  const events = await guest.evaluate(() => window.supportEvents.filter(event => event.type === 'message'));
  assert.equal(events.length, 1);
  assert.equal(Number(events[0].id), reply.data.sequence);
  assert.equal((await api(assigned, '/conversations/' + conversation.id + '/close', 'POST', {})).status, 200);
  await guest.waitForFunction(() => window.supportEvents.some(event => event.type === 'closed'));
  for (const page of people) await page.evaluate(() => window.supportSource?.close());
  assert.equal(inbox.length, 0);
});
