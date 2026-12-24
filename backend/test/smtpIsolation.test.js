import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { createDisabledInvoiceEmailService, SmtpConfigError } from '../src/smtpConfig.js';
import { createTestApp } from './helpers/testApp.js';

// SMTP_* may be exported in the shell or loaded from .env. Tests must not depend on it,
// while the production default must still reject a broken configuration.
const SMTP_KEYS = ['SMTP_MODE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_FROM', 'SMTP_USER', 'SMTP_PASS'];
const saved = Object.fromEntries(SMTP_KEYS.map((key) => [key, process.env[key]]));
const localTestSmtp = {
  SMTP_MODE: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_FROM: 'Sulina Demo <no-reply@sulina.test>',
};
const fakePrisma = {
  product: { findMany: async () => [{ id: 1, name: 'Lamp' }] },
  campaignItem: { findMany: async () => [] },
};

function useSmtpEnv(values) {
  for (const key of SMTP_KEYS) delete process.env[key];
  Object.assign(process.env, values);
}
afterEach(() => {
  for (const key of SMTP_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test('the test app ignores local SMTP settings, valid or invalid', async () => {
  for (const env of [localTestSmtp, { ...localTestSmtp, SMTP_MODE: 'broken' }]) {
    useSmtpEnv(env);
    const server = createTestApp(fakePrisma).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/products`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), [{ id: 1, name: 'Lamp' }]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});

test('the disabled mailer reports disabled and never sends', async () => {
  const mailer = createDisabledInvoiceEmailService();
  assert.equal(mailer.enabled, false);
  assert.deepEqual(await mailer.deliver({ customerId: 1, orderId: 1 }), { status: 'disabled' });
});

test('a test can still inject its own isolated mail service', () => {
  const isolated = { enabled: true, deliver: async () => ({ status: 'sent' }) };
  assert.doesNotThrow(() => createTestApp(fakePrisma, { invoiceEmailService: isolated }));
});

test('the production default does not hide a missing or invalid SMTP setup', () => {
  useSmtpEnv({ ...localTestSmtp, SMTP_MODE: 'broken' });
  assert.throws(() => createApp(fakePrisma), SmtpConfigError);
  useSmtpEnv({ SMTP_MODE: 'smtp', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_FROM: 'shop@example.com' });
  assert.throws(() => createApp(fakePrisma), /SMTP_USER and SMTP_PASS are required/);
  // Configured SMTP needs the delivery store; it is not silently turned off.
  useSmtpEnv(localTestSmtp);
  assert.throws(() => createApp(fakePrisma), /requires a delivery store and mail transport/);
  useSmtpEnv({});
  assert.doesNotThrow(() => createApp(fakePrisma));
});
