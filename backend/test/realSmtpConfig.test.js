import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSmtpTransport, readSmtpConfig } from '../src/smtpConfig.js';

const real = { SMTP_MODE: 'smtp', SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465',
  SMTP_FROM: 'Sulina <sender@example.test>', SMTP_USER: 'sender@example.test', SMTP_PASS: 'dummy-test-secret' };

test('real SMTP uses authenticated TLS and bounded timeouts', () => {
  for (const port of ['465', '587']) {
    const transport = createSmtpTransport(readSmtpConfig({ ...real, SMTP_PORT: port }));
    assert.equal(transport.options.secure, port === '465');
    assert.equal(transport.options.requireTLS, port === '587');
    assert.equal(transport.options.ignoreTLS, false);
    assert.deepEqual(transport.options.auth, { user: real.SMTP_USER, pass: real.SMTP_PASS });
    assert.equal(transport.options.connectionTimeout, 10000);
    transport.close();
  }
});

test('real SMTP rejects incomplete credentials and insecure configuration', () => {
  for (const patch of [
    { SMTP_USER: '' }, { SMTP_PASS: '' }, { SMTP_PORT: '25' },
    { SMTP_HOST: 'localhost' }, { SMTP_HOST: 'smtp://mail.example.test' },
    { SMTP_FROM: 'sender@example.test\r\nBcc: other@example.test' },
  ]) assert.throws(() => readSmtpConfig({ ...real, ...patch }));
});

test('test SMTP stays local and never authenticates with real credentials', () => {
  const config = readSmtpConfig({ ...real, SMTP_MODE: 'test', SMTP_HOST: 'localhost', SMTP_PORT: '1025' });
  const transport = createSmtpTransport(config);
  assert.equal(transport.options.auth, undefined);
  assert.equal(transport.options.ignoreTLS, true);
  assert.throws(() => readSmtpConfig({ ...real, SMTP_MODE: 'test' }));
  transport.close();
});
