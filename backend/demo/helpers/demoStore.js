import { createServer } from 'node:http';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { chromium } from 'playwright-core';
import { createApp } from '../../src/app.js';
import { readAuthConfig } from '../../src/authConfig.js';
import { createConfiguredInvoiceEmailService } from '../../src/smtpConfig.js';
import { createConfiguredNotificationDispatcher } from '../../src/notificationWorker.js';
import { hashPassword } from '../../src/passwords.js';

export const password = 'Only for the isolated demo';
export async function seedDemo(db) {
  const passwordHash = await hashPassword(password);
  async function account(name, role) {
    return db.user.create({ data: { name, role, passwordHash, email: name + '@example.test',
      taxId: name, homeAddress: 'Demo Street 105' } });
  }
  const buyer = await account('buyer', 'CUSTOMER');
  const rival = await account('rival', 'CUSTOMER');
  const manager = await account('manager', 'PRODUCT_MANAGER');
  const category = await db.category.create({ data: { name: 'Demo' } });
  async function product(name, stockQuantity) {
    return db.product.create({ data: { name, stockQuantity, model: '105', serialNumber: name,
      price: '12.50', categoryId: category.id, warrantyStatus: 'Current',
      description: 'Progress demo', distributorInformation: 'Sulina' } });
  }
  return { buyer, rival, manager, lamp: await product('Demo Lamp', 5), last: await product('Last Unit', 1) };
}

export async function startDemo(t, db) {
  const dist = fileURLToPath(new URL('../../../frontend/dist/', import.meta.url));
  await access(dist + 'index.html');
  const inbox = [];
  const smtp = new SMTPServer({
    disabledCommands: ['AUTH', 'STARTTLS'],
    onData(stream, session, callback) {
      simpleParser(stream).then(message => { inbox.push(message); callback(); }, callback);
    },
  });
  smtp.listen(0, '127.0.0.1');
  await once(smtp.server, 'listening');
  t.after(() => new Promise(resolve => smtp.close(resolve)));

  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const app = createApp(db, {
    authConfig: readAuthConfig({ APP_ORIGIN: origin }),
    invoiceEmailService: createConfiguredInvoiceEmailService(db, {
      SMTP_MODE: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.server.address().port,
      SMTP_FROM: 'shop@example.test',
    }),
  });
  app.use(express.static(dist));
  app.get('/{*path}', (req, res) => res.sendFile('index.html', { root: dist }));
  server.on('request', app);
  const browser = await chromium.launch(process.env.DEMO_BROWSER_EXECUTABLE
    ? { executablePath: process.env.DEMO_BROWSER_EXECUTABLE }
    : { channel: process.env.DEMO_BROWSER_CHANNEL || 'chrome' });
  t.after(() => browser.close());
  // Explicit test-only dispatch to loopback SMTP. No ambient SMTP settings.
  const notifications = createConfiguredNotificationDispatcher(db, {
    SMTP_MODE: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.server.address().port,
    SMTP_FROM: 'shop@example.test',
  });
  // smtpPort lets a test build its own dispatcher (for example one with a later clock).
  return { origin, browser, inbox, notifications, smtpPort: smtp.server.address().port };
}
