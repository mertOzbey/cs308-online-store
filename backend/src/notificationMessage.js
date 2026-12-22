const mailbox = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const controls = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

export function notificationAddress(address) {
  if (typeof address !== 'string' || address.length > 254 || controls.test(address) ||
      !mailbox.test(address) || address.indexOf('@') > 64) {
    throw new TypeError('A single notification mailbox is required.');
  }
  return address;
}

export function notificationSender(sender) {
  if (typeof sender !== 'string' || controls.test(sender)) throw new TypeError('Invalid notification sender.');
  const display = /^([^<>]{1,100}) <([^<>]+)>$/.exec(sender);
  if (display) return { name: display[1].trim(), address: notificationAddress(display[2]) };
  return { name: '', address: notificationAddress(sender) };
}

const positiveId = value => Number.isSafeInteger(value) && value > 0;
const money = value => typeof value === 'string' && /^\d{1,22}\.\d{2}$/.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;

// Only these fields are persisted. They are snapshots, never SMTP headers.
export function notificationPayload(kind, payload) {
  if (kind === 'DISCOUNT') {
    const { campaignId, currency, rate, items } = payload ?? {};
    if (positiveId(campaignId) && currency === 'TRY' && money(rate) &&
        Array.isArray(items) && items.length > 0 && items.length <= 100) {
      const lines = items.map(({ productId, name, basePrice, discountedPrice }) => {
        if (!positiveId(productId) || !text(name) || !money(basePrice) || !money(discountedPrice)) {
          throw new TypeError('Invalid discount notification item.');
        }
        return { productId, name, basePrice, discountedPrice };
      });
      return { campaignId, currency, rate, items: lines };
    }
  }
  if (kind === 'REFUND') {
    const { orderId, returnRequestId, productId, name, qty, amount, currency, reference } = payload ?? {};
    if ([orderId, returnRequestId, productId, qty].every(positiveId) &&
        text(name) && money(amount) && currency === 'TRY' && text(reference)) {
      return { orderId, returnRequestId, productId, name, qty, amount, currency, reference };
    }
  }
  throw new TypeError('Invalid notification payload.');
}

export function notificationMessage(row, from) {
  const payload = notificationPayload(row.kind, row.payload);
  const message = {
    from,
    to: { name: '', address: notificationAddress(row.recipient) },
    messageId: row.messageId,
  };
  if (typeof message.messageId !== 'string' || controls.test(message.messageId) ||
      !/^<notification-[a-f0-9]{64}@sulina\.test>$/.test(message.messageId)) {
    throw new TypeError('Invalid notification message ID.');
  }
  if (row.kind === 'DISCOUNT') {
    return {
      ...message,
      subject: 'Sulina discounts on your favorites',
      text: [
        `Campaign #${payload.campaignId}: ${payload.rate}% off your favorites.`,
        '',
        ...payload.items.map(item =>
          `${item.name}: ${item.basePrice} ${payload.currency} → ${item.discountedPrice} ${payload.currency}`),
      ].join('\n'),
    };
  }
  return {
    ...message,
    subject: 'Your Sulina refund was confirmed',
    text: [
      `Order #${payload.orderId} · Return #${payload.returnRequestId}`,
      `Item: ${payload.name}`,
      `Quantity: ${payload.qty}`,
      `Refund amount: ${payload.amount} ${payload.currency}`,
      `Mock refund reference: ${payload.reference}`,
    ].join('\n'),
  };
}
