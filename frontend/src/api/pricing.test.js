import { afterEach, describe, expect, it, vi } from 'vitest'
import { toFixedPrice, updateProductPrice, validatePriceInput } from './pricing.js'

afterEach(() => vi.unstubAllGlobals())

describe('validatePriceInput', () => {
  it('accepts positive TRY amounts with at most two decimals', () => {
    for (const value of ['1', '149.9', '149.90', ' 20.5 ', '9999999999.99']) {
      expect(validatePriceInput(value)).toEqual({ price: value.trim() })
    }
  })

  it('rejects empty, zero, negative, malformed and oversized values', () => {
    for (const value of ['', '0', '0.00', '-5', '1.234', '1,50', '1e3', '.5', '5.', '12345678901', 'abc']) {
      expect(validatePriceInput(value).error).toBeTruthy()
    }
  })
})

it('pads decimal strings to two places without floating point', () => {
  expect(toFixedPrice('149.9')).toBe('149.90')
  expect(toFixedPrice('20')).toBe('20.00')
  expect(toFixedPrice('0.1')).toBe('0.10')
  expect(toFixedPrice('9999999999.99')).toBe('9999999999.99')
})

it('sends the price and the price the editor saw', async () => {
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 3 }) }))
  vi.stubGlobal('fetch', fetchMock)
  await updateProductPrice(3, '25.00', '20.00')
  expect(fetchMock).toHaveBeenCalledWith('/api/admin/catalog/products/3/price', expect.objectContaining({
    method: 'PUT', credentials: 'same-origin', body: JSON.stringify({ price: '25.00', previousPrice: '20.00' }),
  }))
})

it('exposes status, code and the current product on conflicts', async () => {
  const product = { id: 3, price: '30' }
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: false, status: 409, json: async () => ({ error: 'Conflict', code: 'PRICE_CONFLICT', product }),
  })))
  await expect(updateProductPrice(3, '25.00', '20.00')).rejects.toMatchObject({
    status: 409, code: 'PRICE_CONFLICT', product, message: 'Conflict',
  })
})
