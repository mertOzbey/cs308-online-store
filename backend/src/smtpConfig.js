import nodemailer from 'nodemailer';
import { createInvoiceEmailService } from './invoiceEmailService.js';

const testHosts = new Set(['127.0.0.1', 'localhost', '::1', 'mailpit']);

export class SmtpConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmtpConfigError';
  }
}

export function readSmtpConfig(env = process.env) {
  const configured = ['SMTP_MODE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_FROM']
    .some((name) => env[name] !== undefined);
  if (!configured) return Object.freeze({ enabled: false });
  if (env.SMTP_MODE !== 'test') {
    throw new SmtpConfigError('SMTP_MODE must be "test" for the demo mail transport.');
  }
  const host = env.SMTP_HOST?.trim();
  if (!testHosts.has(host)) {
    throw new SmtpConfigError('SMTP_HOST must be a local Mailpit host in test mode.');
  }
  const port = Number(env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SmtpConfigError('SMTP_PORT must be an integer from 1 to 65535.');
  }
  const from = env.SMTP_FROM?.trim();
  if (!from || from.length > 254 || /[\r\n]/.test(from)) {
    throw new SmtpConfigError('SMTP_FROM must be a single non-empty mail address.');
  }
  return Object.freeze({ enabled: true, mode: 'test', host, port, from });
}

export function createConfiguredInvoiceEmailService(db, env = process.env) {
  const config = readSmtpConfig(env);
  if (!config.enabled) {
    return Object.freeze({
      enabled: false,
      deliver: async () => Object.freeze({ status: 'disabled' }),
    });
  }
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: false,
    ignoreTLS: true,
  });
  return createInvoiceEmailService({ db, transport, from: config.from });
}
