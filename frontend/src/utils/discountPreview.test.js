import { expect, it } from 'vitest'
import { previewDiscountedPrice } from './discountPreview.js'

it('matches backend half-up discount rounding', () => {
  expect(previewDiscountedPrice('100.00', '25')).toBe('75.00')
  expect(previewDiscountedPrice('19.99', '33.33')).toBe('13.33')
  expect(previewDiscountedPrice('0.03', '50')).toBe('0.02')
})

it('rejects invalid rates and prices', () => {
  expect(previewDiscountedPrice('0.00', '25')).toBeNull()
  expect(previewDiscountedPrice('100', '0')).toBeNull()
  expect(previewDiscountedPrice('100', '100')).toBeNull()
})