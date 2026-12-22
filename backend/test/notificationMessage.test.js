import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationAddress, notificationSender } from '../src/notificationMessage.js';
import { createNotificationDispatcher } from '../src/notificationOutbox.js';

test('notification headers accept one mailbox and reject control characters and extra recipients', () => {
  assert.deepEqual(notificationSender('Sulina Demo <shop@example.test>'), {
    address: 'shop@example.test', name: 'Sulina Demo',
  });
  assert.equal(notificationAddress('customer+store@example.test'), 'customer+store@example.test');
  for (const address of ['shop@example.test\r\nBcc: other@example.test',
    'shop@example.test,other@example.test', 'shop@example.test\n',
    'shop@example.test;other@example.test', 'Shop <shop@example.test>']) {
    assert.throws(() => notificationAddress(address), TypeError);
  }
  assert.throws(() => notificationSender('Sulina\r\nBcc: leaked@example.test <shop@example.test>'), TypeError);
});

test('disabled SMTP does not touch the delivery store or consume an attempt', async () => {
  const dispatcher = createNotificationDispatcher({
    db: { notificationOutbox: { findMany: () => assert.fail('Unexpected claim') } },
  });
  assert.deepEqual(await dispatcher.dispatchBatch(), {
    enabled: false, claimed: 0, sent: 0, failed: 0, superseded: 0,
  });
  await assert.rejects(dispatcher.dispatchBatch({ limit: 51 }), RangeError);
});
