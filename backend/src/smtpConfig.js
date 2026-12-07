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
  if (!['test', 'smtp'].includes(env.SMTP_MODE)) {
    throw new SmtpConfigError('SMTP_MODE must be "test" or "smtp".');
  }
  const host = env.SMTP_HOST?.trim();
  if (env.SMTP_MODE === 'test' && !testHosts.has(host)) {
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
  if (env.SMTP_MODE === 'test') {
    return Object.freeze({ enabled: true, mode: 'test', host, port, from });
  }
  if (!host || !/^[a-zA-Z0-9.-]+$/.test(host) || testHosts.has(host)) {
    throw new SmtpConfigError('SMTP_HOST must be your mail provider hostname.');
  }
  if (![465, 587].includes(port)) {
    throw new SmtpConfigError('Real SMTP requires port 465 or 587 with TLS.');
  }
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;
  if (!user || !pass?.trim()) {
    throw new SmtpConfigError('SMTP_USER and SMTP_PASS are required for real email.');
  }
  return Object.freeze({ enabled: true, mode: 'smtp', host, port, from, user, pass });
}

export function createSmtpTransport(config) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.mode !== 'test' && config.port === 465,
    ignoreTLS: config.mode === 'test',
    requireTLS: config.mode !== 'test' && config.port === 587,
    ...(config.mode === 'smtp' ? { auth: { user: config.user, pass: config.pass } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

// Sends nothing. Used when SMTP is not configured, and injected by tests so they
// never depend on, or send through, the developer's SMTP settings.
export function createDisabledInvoiceEmailService() {
  return Object.freeze({
    enabled: false,
    deliver: async () => Object.freeze({ status: 'disabled' }),
  });
}

// Fails fast on a missing or invalid SMTP configuration; it is never silently disabled.
export function createConfiguredInvoiceEmailService(db, env = process.env) {
  const config = readSmtpConfig(env);
  if (!config.enabled) return createDisabledInvoiceEmailService();
  const transport = createSmtpTransport(config);
  return createInvoiceEmailService({ db, transport, from: config.from });
}
