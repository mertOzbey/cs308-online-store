// Exact TRY campaign arithmetic. Money is BigInt kuruş and rates are BigInt basis points.
const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const RATE_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
export const MIN_RATE_BP = 100n;
export const MAX_RATE_BP = 9999n;

function toMinorUnits(text) {
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatMinorUnits(units) {
  const text = units.toString().padStart(3, '0');
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}

// A positive Decimal(12,2) price given as a string, or a Prisma Decimal read from the database.
export function parsePrice(value) {
  const text = typeof value === 'object' && typeof value?.toFixed === 'function' ? value.toFixed(2) : value;
  if (typeof text !== 'string' || !MONEY_PATTERN.test(text)) return null;
  const cents = toMinorUnits(text);
  return cents > 0n ? cents : null;
}

export const formatPrice = formatMinorUnits;

// Discount percentage from 1 to 99.99 with at most two decimals, given as a string.
export function parseRate(value) {
  if (typeof value !== 'string' || !RATE_PATTERN.test(value)) return null;
  const bp = toMinorUnits(value);
  return bp >= MIN_RATE_BP && bp <= MAX_RATE_BP ? bp : null;
}

export const formatRate = formatMinorUnits;

// base × (100 − rate) / 100, rounded half-up to the kuruş.
export function discountedCents(baseCents, rateBp) {
  return (2n * baseCents * (10000n - rateBp) + 10000n) / 20000n;
}
