import 'dotenv/config';
import { createSmtpTransport, readSmtpConfig } from '../src/smtpConfig.js';

let transport;
try {
  const config = readSmtpConfig();
  if (!config.enabled) throw new Error('Email transport is disabled.');
  transport = createSmtpTransport(config);
  await transport.verify();
  console.log('SMTP connection and authentication verified. No email was sent.');
} catch {
  console.error('SMTP verification failed. Check SMTP_MODE, host, port and sender credentials in .env.');
  process.exitCode = 1;
} finally {
  transport?.close();
}
