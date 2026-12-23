// Currency is stored as Decimal(12,2) or Decimal(24,2). Avoid floating point
// and Decimal's default significant-digit precision during multiplication.
export function minorUnits(value) {
  const text = typeof value === 'string' ? value : value?.toFixed?.(2);
  if (typeof text !== 'string' || !/^\d+\.\d{2}$/.test(text)) {
    throw new TypeError('A non-negative two-place decimal is required.');
  }
  return BigInt(text.replace('.', ''));
}

export function moneyString(cents) {
  if (typeof cents !== 'bigint' || cents < 0n) throw new TypeError('Invalid minor units.');
  const digits = cents.toString().padStart(3, '0');
  return digits.slice(0, -2) + '.' + digits.slice(-2);
}

export function refundAmount(unitPrice, qty) {
  if (!Number.isInteger(qty) || qty < 1 || qty > 2_147_483_647) {
    throw new TypeError('Invalid return quantity.');
  }
  const cents = minorUnits(unitPrice) * BigInt(qty);
  if (cents <= 0n || cents >= 10n ** 24n) throw new TypeError('Refund amount outside supported range.');
  return cents;
}
