import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSmtpConfig, SmtpConfigError } from '../src/smtpConfig.js';

test('SMTP is disabled when the optional demo environment is absent', () => {
  assert.deepEqual(readSmtpConfig({}), { enabled: false });
});

test('SMTP accepts only an explicit local test mailbox', () => {
  assert.deepEqual(readSmtpConfig({
    SMTP_MODE: 'test',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_FROM: 'Sulina Demo <no-reply@sulina.test>',
  }), {
    enabled: true,
    mode: 'test',
    host: '127.0.0.1',
    port: 1025,
    from: 'Sulina Demo <no-reply@sulina.test>',
  });
  assert.throws(() => readSmtpConfig({
    SMTP_MODE: 'production',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_FROM: 'real@example.com',
  }), SmtpConfigError);
});
