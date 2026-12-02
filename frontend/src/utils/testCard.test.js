import { expect, it } from 'vitest'
import { resolveTestCard } from './testCard.js'

it.each([
  ['4242424242424242', 'mock_approve'],
  [' 4242 4242 4242 4242 ', 'mock_approve'],
  ['4000-0000-0000-0002', 'mock_decline'],
])('maps the documented test number %s to its payment token', (input, token) => {
  expect(resolveTestCard(input)).toEqual({ paymentToken: token })
})

it.each(['', '   ', null, 4242424242424242, '4242', '42424242424242421',
  '4242x4242x4242x4242', '4242--4242-4242-4242', '4242 4242 4242 424２',
])('rejects missing or malformed input', (input) => {
  expect(resolveTestCard(input)).toEqual({ error: expect.any(String) })
})

it('detects every single-digit substitution before checking the sandbox list', () => {
  const card = '4242424242424242'
  for (let position = 0; position < card.length; position++) {
    for (const digit of '0123456789') {
      if (digit === card[position]) continue
      const mistyped = card.slice(0, position) + digit + card.slice(position + 1)
      expect(resolveTestCard(mistyped).error).toMatch(/check digit/i)
    }
  }
})

it.each(['5555555555554444', '0000000000000000'])(
  'rejects a checksum-valid number outside the sandbox list', (number) => {
    expect(resolveTestCard(number).error).toMatch(/listed test numbers/i)
  },
)
