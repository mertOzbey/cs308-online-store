import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createInvoiceEmailService } from '../src/invoiceEmailService.js';

function orderSnapshot() {
  return {
    id: 9601,
    customerId: 96,
    invoiceNumber: 'INV-SCRUM-96',
    purchasedAt: new Date('2026-11-30T09:30:00Z'),
    currency: 'TRY',
    total: '250.90',
    customerName: 'İlgin Şahin',
    customerEmail: 'ilgin@example.test',
    deliveryAddress: 'Çiçek Sokak 96, İstanbul',
    items: [{
      productId: 1,
      name: 'Güneş Kremi',
      quantity: 2,
      unitPrice: '125.45',
      lineTotal: '250.90',
    }],
  };
}

function fakeDatabase(order) {
  let delivery;
  return {
    order: {
      findFirst: async ({ where }) => (
        where.customerId === order.customerId &&
        (where.id === order.id || where.invoiceNumber === order.invoiceNumber)
          ? structuredClone(order) : null
      ),
    },
    invoiceEmailDelivery: {
      upsert: async ({ create }) => {
        delivery ??= {
          ...create, status: 'pending', attemptCount: 0, lastError: null, sentAt: null,
        };
        return structuredClone(delivery);
      },
      update: async ({ data }) => {
        delivery = {
          ...delivery,
          ...data,
          attemptCount: data.attemptCount?.increment
            ? delivery.attemptCount + data.attemptCount.increment
            : delivery.attemptCount,
        };
        return structuredClone(delivery);
      },
    },
  };
}

async function pdfText(buffer) {
  const loading = getDocument({ data: new Uint8Array(buffer), useSystemFonts: false });
  const pdf = await loading.promise;
  const page = await pdf.getPage(1);
  const content = await page.getTextContent();
  const text = content.items.map((item) => item.str).join(' ');
  await loading.destroy();
  return text;
}

test('invoice mail uses the stored address and attaches the matching PDF once', async () => {
  const order = orderSnapshot();
  const db = fakeDatabase(order);
  const messages = [];
  const service = createInvoiceEmailService({
    db,
    from: 'Sulina Demo <no-reply@sulina.test>',
    transport: { sendMail: async (message) => messages.push(message) },
  });

  const first = await service.deliver({ customerId: order.customerId, orderId: order.id });
  const replay = await service.deliver({
    customerId: order.customerId,
    invoiceNumber: order.invoiceNumber,
  });

  assert.equal(first.status, 'sent');
  assert.deepEqual(replay, first);
  assert.equal(first.attemptCount, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, order.customerEmail);
  assert.equal(messages[0].messageId, '<invoice-9601@sulina.test>');
  assert.equal(messages[0].attachments[0].contentType, 'application/pdf');
  assert.match(messages[0].text, /INV-SCRUM-96/);
  assert.match(messages[0].text, /250.90 TRY/);
  const attachmentText = await pdfText(messages[0].attachments[0].content);
  assert.match(attachmentText, /INV-SCRUM-96/);
  assert.match(attachmentText, /250.90 TRY/);
  assert.match(attachmentText, /İlgin Şahin/);
});

test('an SMTP failure is a delivery result and can retry the same invoice', async () => {
  const order = orderSnapshot();
  const db = fakeDatabase(order);
  let available = false;
  let sends = 0;
  const service = createInvoiceEmailService({
    db,
    from: 'no-reply@sulina.test',
    transport: { sendMail: async () => {
      sends += 1;
      if (!available) throw new Error('test SMTP unavailable');
    } },
  });
  const failed = await service.deliver({ customerId: order.customerId, orderId: order.id });
  available = true;
  const sent = await service.deliver({ customerId: order.customerId, orderId: order.id });

  assert.deepEqual({ status: failed.status, invoiceNumber: failed.invoiceNumber, attemptCount: failed.attemptCount }, {
    status: 'failed', invoiceNumber: order.invoiceNumber, attemptCount: 1,
  });
  assert.deepEqual({ status: sent.status, invoiceNumber: sent.invoiceNumber, attemptCount: sent.attemptCount }, {
    status: 'sent', invoiceNumber: order.invoiceNumber, attemptCount: 2,
  });
  assert.equal(sends, 2);
});
