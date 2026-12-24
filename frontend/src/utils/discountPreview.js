const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/
const RATE_PATTERN = /^\d{1,3}(\.\d{1,2})?$/

function toMinorUnits(text) {
  const [whole, fraction = ''] = String(text).split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function formatMinorUnits(units) {
  const text = units.toString().padStart(3, '0')
  return `${text.slice(0, -2)}.${text.slice(-2)}`
}

export function previewDiscountedPrice(basePrice, rate) {
  const baseText = String(basePrice ?? '').trim()
  const rateText = String(rate ?? '').trim()
  if (!MONEY_PATTERN.test(baseText) || !RATE_PATTERN.test(rateText)) return null
  const baseCents = toMinorUnits(baseText)
  const rateBp = toMinorUnits(rateText)
  if (baseCents <= 0n || rateBp < 100n || rateBp > 9999n) return null
  const cents = (2n * baseCents * (10000n - rateBp) + 10000n) / 20000n
  if (cents <= 0n || cents >= baseCents) return null
  return formatMinorUnits(cents)
}