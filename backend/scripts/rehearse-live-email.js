import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { readAuthConfig } from '../src/authConfig.js';
import { createInvoiceEmailService } from '../src/invoiceEmailService.js';
import { createSmtpTransport, readSmtpConfig } from '../src/smtpConfig.js';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { seedDemo, password } from '../demo/helpers/demoStore.js';

// Deliberately outside test/ and demo/: ordinary test commands cannot discover it.
const args = process.argv.slice(2);
if (args.length !== 3 || args[0] !== '--send' || args[1] !== '--recipient' ||
    !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(args[2])) {
  throw new Error('Opt in explicitly: node scripts/rehearse-live-email.js --send --recipient YOUR_OWN_TEST_EMAIL');
}
const recipient = args[2];
const config = readSmtpConfig();
assert.equal(config.mode, 'smtp', 'Configure real SMTP locally; never commit credentials.');
const { db } = useTestDatabase();
test('SCRUM-117 explicitly requested live invoice email (SMTP evidence only)', async t => {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const run = { revision, step: 'setup', orderId: null, smtpAccepted: false, inboxDelivery: 'not observed' };
  const transport = createSmtpTransport(config);
  t.after(() => transport.close());
  try {
    await transport.verify();
    const { buyer, lamp } = await seedDemo(db);
    await db.user.update({ where: { id: buyer.id }, data: { email: recipient } });
    const invoiceEmailService = createInvoiceEmailService({
      db, from: config.from,
      transport: {
        async sendMail(message) {
          assert.equal(message.to, recipient, 'Only the explicitly selected recipient is allowed.');
          const receipt = await transport.sendMail(message);
          run.smtpAccepted = receipt.accepted?.some(address =>
            String(address).toLowerCase() === recipient.toLowerCase()) === true;
          return receipt;
        },
      },
    });
    const server = createApp(db, {
      authConfig: readAuthConfig({ APP_ORIGIN: 'http://localhost:5173' }),
      invoiceEmailService,
    }).listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' };
    const login = await fetch(base + '/api/auth/login', {
      method: 'POST', headers, body: JSON.stringify({ email: recipient, password }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    run.step = 'real checkout, persisted invoice and SMTP handoff';
    const response = await fetch(base + '/api/checkout', {
      method: 'POST', headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ idempotencyKey: randomUUID(), paymentToken: 'mock_approve',
        items: [{ productId: lamp.id, quantity: 2 }] }),
    });
    const result = await response.json();
    run.orderId = result.order?.orderId ?? null;
    run.invoiceNumber = result.order?.invoiceNumber ?? null;
    assert.equal(response.status, 201);
    assert.equal(result.invoiceEmail.status, 'sent');
    assert.equal(run.smtpAccepted, true);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: lamp.id } })).stockQuantity, 3);
    t.diagnostic(JSON.stringify({ ...run, result: 'PASS', note: 'SMTP acceptance does not prove inbox delivery.' }));
  } catch {
    // Do not echo provider errors, addresses, credentials or session cookies.
    throw new Error(JSON.stringify({ ...run, result: 'FAIL' }));
  }
});
