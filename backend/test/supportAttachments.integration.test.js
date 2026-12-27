import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { after, test } from 'node:test';
import { crc32 } from 'node:zlib';
import { readAuthConfig } from '../src/authConfig.js';
import { createDatabaseClient, maintenanceClient } from '../src/db.js';
import { createSessionService } from '../src/sessions.js';
import { sendSupportMessage } from '../src/supportService.js';
import { parseUpload } from '../src/supportUpload.js';
import { media } from './fixtures/supportMedia.js';
import { createTestApp } from './helpers/testApp.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase({ afterMigrate: setUp });
const authConfig = readAuthConfig({});
const origin = authConfig.allowedOrigins[0];
const sessions = createSessionService(db);
let server, base, buyer, agent;

async function account(role) {
  const { id } = await db.user.create({ data: {
    name: role, role, email: randomUUID() + '@example.test',
    taxId: 'Synthetic', homeAddress: 'Test street', passwordHash: 'Synthetic',
  } });
  const { token } = await sessions.issueSession(id);
  return { id, cookie: authConfig.cookieName + '=' + token };
}

const listen = async client => {
  const app = createTestApp(client, { authConfig });
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  return { server: listener, base: 'http://127.0.0.1:' + listener.address().port + '/api/support' };
};
const stop = listener => new Promise(resolve => listener.close(resolve));

async function setUp() {
  buyer = await account('CUSTOMER');
  agent = await account('SUPPORT_AGENT');
  ({ server, base } = await listen(db));
}
after(async () => { if (server) await stop(server); });

async function post(path, user, data = {}) {
  const multipart = data instanceof FormData;
  return fetch(base + path, {
    method: 'POST', headers: { Origin: origin, Cookie: user?.cookie ?? '',
      ...(!multipart && { 'Content-Type': 'application/json' }) },
    body: multipart ? data : JSON.stringify(data),
  });
}
async function guest() {
  const result = await post('/identity');
  return { cookie: result.headers.getSetCookie()[0].split(';')[0] };
}
async function start(user) {
  const response = await post('/conversations', user, { clientConversationId: randomUUID() });
  assert.equal(response.status, 201);
  return '/conversations/' + (await response.json()).id;
}
function form(file, key = randomUUID(), body = '') {
  const data = new FormData();
  data.set('file', new Blob([file.bytes], { type: file.contentType }), file.name);
  data.set('clientMessageId', key);
  if (body) data.set('body', body);
  return data;
}
const upload = (path, user, ...args) => post(path + '/messages', user, form(...args));
const get = (path, user, host = base) => fetch(host + path, { headers: { Cookie: user.cookie } });
const downloadPath = (path, file) => path + '/attachments/' + file.id;

async function checkBytes(path, user, attachment, file, host) {
  const response = await get(downloadPath(path, attachment), user, host);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="' + attachment.name + '"');
  assert.equal(response.headers.get('content-type'), file.contentType);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), file.bytes);
}

test('guest, customer and claimant exchange exact bytes with metadata-only history and fresh server reads', async t => {
  const raw = maintenanceClient(url);
  t.after(() => raw.$disconnect());
  for (const owner of [buyer, await guest()]) {
    const path = await start(owner);
    assert.equal((await post(path + '/claim', agent)).status, 200);
    const receipts = [];
    for (const [i, file] of Object.values(media).entries()) {
      const [sender, reader] = i % 2 ? [agent, owner] : [owner, agent];
      const body = i < 2 ? '' : 'Inspect this file';
      const response = await upload(path, sender, file, randomUUID(), body);
      assert.equal(response.status, 200, await response.clone().text());
      const ack = await response.json();
      receipts.push(ack);
      assert.equal(ack.sequence, i + 1);
      assert.equal(ack.sender, sender === owner ? 'owner' : 'agent');
      assert.equal(ack.body, body);
      const { attachment } = ack;
      assert.deepEqual(Object.keys(attachment).sort(), ['contentType', 'id', 'name', 'size']);
      assert.match(attachment.name, /^attachment-[a-f0-9-]{36}\.(pdf|jpg|png|mp4)$/);
      assert.equal(attachment.size, file.bytes.length);
      assert.equal(attachment.contentType, file.contentType);
      const stored = await raw.supportAttachment.findUniqueOrThrow({ where: { id: attachment.id } });
      assert.match(stored.content, /^enc:v\d+:/);
      assert.match(stored.fingerprint, /^enc:v\d+:/);
      assert.ok(!JSON.stringify(stored).includes(file.name));
      await checkBytes(path, reader, attachment, file);
    }
    const fresh = createDatabaseClient(url);
    const restarted = await listen(fresh);
    try {
      assert.deepEqual((await (await get(path + '/messages', owner, restarted.base)).json()).messages, receipts);
      await checkBytes(path, owner, receipts.at(-1).attachment, media.mp4, restarted.base);
    } finally {
      await stop(restarted.server);
      await fresh.$disconnect();
    }
  }
});

test('authorization binds both IDs, refreshes roles and stops downloads and new files at closure', async () => {
  const owner = await guest();
  const path = await start(owner);
  const second = await start(owner);
  const key = randomUUID();
  const ack = await (await upload(path, owner, media.jpg, key)).json();
  const file = downloadPath(path, ack.attachment);
  assert.equal((await get(downloadPath(second, ack.attachment), owner)).status, 404);
  assert.equal((await fetch(base + file)).status, 401);
  const claimant = await account('SUPPORT_AGENT');
  for (const other of [await guest(), buyer, agent, claimant]) {
    assert.equal((await get(file, other)).status, 404);
    assert.equal((await upload(path, other, media.pdf)).status, 404);
  }
  await post(path + '/claim', claimant);
  await checkBytes(path, claimant, ack.attachment, media.jpg);
  assert.equal((await get(file, agent)).status, 404);
  await db.user.update({ where: { id: claimant.id }, data: { role: 'SALES_MANAGER' } });
  assert.equal((await get(file, claimant)).status, 403);
  assert.equal((await upload(path, claimant, media.pdf)).status, 403);
  assert.equal((await post(path + '/close', owner)).status, 200);
  assert.equal((await get(file, owner)).status, 409);
  assert.equal((await upload(path, owner, media.pdf)).status, 409);
  assert.deepEqual(await (await upload(path, owner, media.jpg, key)).json(), ack);
});

test('concurrent retries commit once and changed text, bytes or transport conflict', async () => {
  const path = await start(buyer);
  const key = randomUUID();
  const repeat = () => upload(path, buyer, media.png, key, 'Text');
  const before = await db.supportAttachment.count();
  const [one, two] = await Promise.all([repeat(), repeat()]);
  assert.equal(one.status, 200);
  assert.deepEqual(await one.json(), await two.json());
  assert.equal(await db.supportAttachment.count(), before + 1);
  assert.equal((await upload(path, buyer, media.jpg, key, 'Text')).status, 409);
  assert.equal((await upload(path, buyer, media.png, key, 'Other')).status, 409);
  assert.equal((await post(path + '/messages', buyer, { clientMessageId: key, body: 'Text' })).status, 409);
  assert.equal((await (await get(path, buyer)).json()).lastSequence, 1);
});

test('a database failure after inserting a file rolls back the file, message and sequence', async () => {
  const path = await start(buyer);
  const id = Number(path.split('/').at(-1));
  const request = new Response(form(media.pdf));
  const { input, attachment } = await parseUpload(Buffer.from(await request.arrayBuffer()), request.headers.get('content-type'));
  const before = await db.supportAttachment.count();
  await assert.rejects(sendSupportMessage(db, { kind: 'CUSTOMER', id: buyer.id }, id, input, {
    attachment, afterAppend: async (tx, message) => {
      const file = await tx.supportAttachment.findUniqueOrThrow({ where: { messageId: message.id } });
      await tx.supportAttachment.create({ data: file });
    },
  }), { code: 'P2002' });
  assert.equal(await db.supportAttachment.count(), before);
  assert.equal((await (await get(path, buyer)).json()).lastSequence, 0);
  assert.equal((await (await upload(path, buyer, media.pdf, input.clientMessageId)).json()).sequence, 1);
});

test('rejects fake, oversize and aborted transfers before writing any message', async () => {
  const path = await start(buyer);
  const count = await db.supportAttachment.count();
  const fake = { ...media.pdf, bytes: Buffer.from('%PDF-1.4\nNot a real document\n%%EOF') };
  assert.equal((await upload(path, buyer, fake)).status, 415);
  for (const [extra, code] of [[1, 'FILE_TOO_LARGE'], [65536, 'UPLOAD_TOO_LARGE']]) {
    const response = await upload(path, buyer, { ...media.png, bytes: Buffer.alloc(5 * 1024 * 1024 + extra) });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, code);
  }
  const incoming = once(server, 'request');
  const client = httpRequest(base + path + '/messages', { method: 'POST', headers: {
    Cookie: buyer.cookie, Origin: origin, 'Content-Type': 'multipart/form-data; boundary=partial',
  } });
  client.on('error', () => {});
  client.write('--partial\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n%PDF-1.4');
  const [request] = await incoming;
  const aborted = once(request, 'aborted');
  client.destroy();
  await aborted;
  assert.equal(await db.supportAttachment.count(), count);
  assert.equal((await (await get(path, buyer)).json()).lastSequence, 0);
});

test('revoking a session while a multipart transfer is in progress prevents the write', async () => {
  const user = await account('CUSTOMER');
  const path = await start(user);
  const upload = new Response(form(media.jpg));
  const bytes = Buffer.from(await upload.arrayBuffer());
  const incoming = once(server, 'request');
  const client = httpRequest(base + path + '/messages', { method: 'POST', headers: {
    Cookie: user.cookie, Origin: origin, 'Content-Type': upload.headers.get('content-type'),
  } });
  const response = once(client, 'response');
  client.write(bytes.subarray(0, 128));
  const [request] = await incoming;
  // The multipart reader starts consuming bytes only after initial authorization.
  await once(request, 'resume');
  await sessions.revokeSession(user.cookie.split('=')[1]);
  client.end(bytes.subarray(128));
  const [result] = await response;
  result.resume();
  assert.equal(result.statusCode, 401);
  assert.equal(await db.supportMessage.count({ where: { conversationId: Number(path.split('/').at(-1)) } }), 0);
});

test('one rolling file allowance covers concurrent chats, retries are free and another guest is independent', async () => {
  const owner = await guest();
  const first = await start(owner);
  const second = await start(owner);
  const key = randomUUID();
  const ack = await (await upload(first, owner, media.jpg, key)).json();
  for (let i = 1; i < 11; i++) assert.equal((await upload(first, owner, media.png)).status, 200);
  const pair = await Promise.all([first, second].map(path => upload(path, owner, media.mp4)));
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 429]);
  assert.equal((await pair.find(r => r.status === 429).json()).code, 'UPLOAD_QUOTA');
  assert.deepEqual(await (await upload(first, owner, media.jpg, key)).json(), ack);
  const next = await guest();
  assert.equal((await upload(await start(next), next, media.jpg)).status, 200);
});

test('four maximum-size PNGs reach the byte allowance independently of file count', async () => {
  // A valid ancillary text chunk brings the image to exactly the file limit.
  const png = media.png.bytes;
  const text = Buffer.alloc(5 * 1024 * 1024 - png.length, 65);
  text.writeUInt32BE(text.length - 12);
  text.write('tEXtNote\0', 4);
  text.writeUInt32BE(crc32(text.subarray(4, -4)), text.length - 4);
  const file = { ...media.png, bytes: Buffer.concat([png.subarray(0, -12), text, png.subarray(-12)]) };
  const user = await guest();
  const path = await start(user);
  for (let i = 0; i < 4; i++) {
    const response = await upload(path, user, file);
    assert.equal(response.status, 200);
    if (!i) await checkBytes(path, user, (await response.json()).attachment, file);
  }
  assert.equal((await upload(path, user, media.jpg)).status, 429);
  assert.equal((await (await get(path, user)).json()).lastSequence, 4);
});
