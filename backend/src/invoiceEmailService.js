import { loadInvoiceDocuments } from './invoicePdf.js';

function filename(invoiceNumber) {
  return `${invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
}

function deliveryResult(delivery, invoiceNumber) {
  return Object.freeze({
    status: delivery.status,
    invoiceNumber,
    messageId: delivery.messageId,
    attemptCount: delivery.attemptCount,
  });
}

// SMTP runs only after loadInvoiceDocuments finds an already-persisted order.
// The delivery row is keyed by that order, keeping every retry on one invoice.
export function createInvoiceEmailService({ db, transport, from, now = () => new Date() }) {
  if (!db?.invoiceEmailDelivery || typeof transport?.sendMail !== 'function') {
    throw new TypeError('Invoice email requires a delivery store and mail transport.');
  }
  if (typeof from !== 'string' || !from.trim()) throw new TypeError('Invoice email requires a sender.');

  return Object.freeze({
    enabled: true,
    async deliver(identity) {
      const { screen: invoice, pdf } = await loadInvoiceDocuments(db, identity);
      const messageId = `<invoice-${invoice.orderId}@sulina.test>`;
      let delivery = await db.invoiceEmailDelivery.upsert({
        where: { orderId: invoice.orderId },
        create: { orderId: invoice.orderId, messageId },
        update: {},
      });
      if (delivery.status === 'sent') return deliveryResult(delivery, invoice.invoiceNumber);

      delivery = await db.invoiceEmailDelivery.update({
        where: { orderId: invoice.orderId },
        data: {
          status: 'pending',
          attemptCount: { increment: 1 },
          lastAttemptAt: now(),
          lastError: null,
        },
      });
      try {
        await transport.sendMail({
          from,
          to: invoice.customer.email,
          messageId,
          subject: `Sulina faturanız ${invoice.invoiceNumber}`,
          text: [
            `Merhaba ${invoice.customer.name},`,
            '',
            `${invoice.invoiceNumber} numaralı faturanız ektedir.`,
            `Toplam: ${invoice.total} ${invoice.currency}`,
          ].join('\n'),
          attachments: [{
            filename: filename(invoice.invoiceNumber),
            content: pdf,
            contentType: 'application/pdf',
          }],
        });
      } catch {
        delivery = await db.invoiceEmailDelivery.update({
          where: { orderId: invoice.orderId },
          data: { status: 'failed', sentAt: null, lastError: 'SMTP_DELIVERY_FAILED' },
        });
        return deliveryResult(delivery, invoice.invoiceNumber);
      }
      delivery = await db.invoiceEmailDelivery.update({
        where: { orderId: invoice.orderId },
        data: { status: 'sent', sentAt: now(), lastError: null },
      });
      return deliveryResult(delivery, invoice.invoiceNumber);
    },
  });
}
