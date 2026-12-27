import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { media } from '../test/fixtures/supportMedia.js';
import { password, seedDemo, startDemo } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('support client sends a playable file, resumes its receipt and refreshes the assigned cart', async t => {
  const { buyer, rival, lamp } = await seedDemo(db);
  await db.user.update({ where: { id: rival.id }, data: { role: 'SUPPORT_AGENT' } });
  const { origin, browser, inbox } = await startDemo(t, db);
  async function login(email) {
    const page = await browser.newPage();
    // Load the shared ES module in the test browser before the widget exists.
    // Only this test route serves source. All API requests use the real application.
    await page.route(origin + '/test-support.js', route => route.fulfill({
      path: fileURLToPath(new URL('../../frontend/src/api/support.js', import.meta.url)),
      contentType: 'text/javascript',
    }));
    await page.goto(origin + '/about');
    await page.evaluate(async credentials => {
      window.support = await import('/test-support.js');
      window.post = async (path, body) => {
        const response = await fetch('/api/' + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error('Failed to post ' + path);
        return response.json();
      };
      await window.post('auth/login', credentials);
    }, { email, password });
    return page;
  }
  const customer = await login(buyer.email);
  const agent = await login(rival.email);
  const { id } = await customer.evaluate(() =>
    window.post('support/conversations', { clientConversationId: crypto.randomUUID() }));
  await agent.evaluate(id => window.post('support/conversations/' + id + '/claim', {}), id);
  await agent.evaluate(id => {
    const source = new EventSource('/api/support/conversations/' + id + '/events');
    source.onmessage = event => {
      window.received = JSON.parse(event.data);
      source.close();
    };
  }, id);
  const { ack, replay, progress } = await customer.evaluate(async ({ id, bytes }) => {
    const file = new File([new Uint8Array(bytes)], 'clip.mp4', { type: 'video/mp4' });
    const draft = { clientMessageId: crypto.randomUUID(), file };
    let progress = 0;
    const ack = await window.support.sendSupportMessage(id, draft, { onProgress: e => { progress = e.loaded; } });
    return { ack, replay: await window.support.sendSupportMessage(id, draft), progress };
  }, { id, bytes: [...media.mp4.bytes] });
  assert.deepEqual(replay, ack);
  assert.ok(progress >= media.mp4.bytes.length);
  await agent.waitForFunction(() => !!window.received);
  assert.deepEqual(await agent.evaluate(() => window.received), ack);
  const playback = await agent.evaluate(async id => {
    const blob = await window.support.downloadSupportAttachment(id, window.received.attachment);
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(blob);
    try {
      await video.play();
      if (!video.ended) await new Promise((resolve, reject) => {
        video.onended = resolve;
        video.onerror = () => reject(new Error('Playback failed.'));
        setTimeout(() => reject(new Error('Playback timed out.')), 5000);
      });
      return { frames: video.getVideoPlaybackQuality().totalVideoFrames, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
    } finally {
      URL.revokeObjectURL(video.src);
    }
  }, id);
  assert.ok(playback.frames > 0);
  assert.deepEqual(Buffer.from(playback.bytes), media.mp4.bytes);
  for (const quantity of [2, 0]) {
    await customer.evaluate(({ id, productId, quantity }) => window.support.syncSupportCart(id,
      quantity ? [{ product: { id: productId, price: '0.01' }, quantity }] : []), { id, productId: lamp.id, quantity });
    const context = await agent.evaluate(id => window.support.getSupportContext(id), id);
    assert.deepEqual(context.customer.cart.items, quantity ?
      [{ productId: lamp.id, name: lamp.name, quantity, unitPrice: '12.50' }] : []);
  }
  assert.equal(inbox.length, 0);
});
