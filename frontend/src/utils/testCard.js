// Public demo numbers; the checkout API accepts only the corresponding token.
export const TEST_CARDS = Object.freeze({
  approved: '4242 4242 4242 4242',
  declined: '4000 0000 0000 0002',
})

const tokens = new Map([
  [TEST_CARDS.approved.replaceAll(' ', ''), 'mock_approve'],
  [TEST_CARDS.declined.replaceAll(' ', ''), 'mock_decline'],
])

function passesLuhn(digits) {
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let value = Number(digits[i])
    if (double) {
      value *= 2
      if (value > 9) value -= 9
    }
    sum += value
    double = !double
  }
  return sum % 10 === 0
}

export function resolveTestCard(input) {
  const text = typeof input === 'string' ? input.trim() : ''
  if (!text) return { error: 'Enter a test card number.' }
  if (!/^(?:[0-9]{16}|[0-9]{4}([ -])[0-9]{4}\1[0-9]{4}\1[0-9]{4})$/.test(text)) {
    return { error: 'Enter 16 digits, optionally grouped in fours with spaces or hyphens.' }
  }

  const digits = text.replace(/[ -]/g, '')
  if (!passesLuhn(digits)) {
    return { error: 'The check digit does not match. Check the number and try again.' }
  }
  const paymentToken = tokens.get(digits)
  if (!paymentToken) return { error: 'Use one of the listed test numbers.' }
  return { paymentToken }
}
