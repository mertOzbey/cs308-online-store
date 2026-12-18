// Sales manager pricing (SCRUM-37):
//   GET /api/admin/catalog/pricing           listed and awaiting_price products
//   PUT /api/admin/catalog/products/:id/price { price, previousPrice }

// Mirrors the backend rule: positive TRY amount, at most 10 integer digits and 2 decimals.
const PRICE_PATTERN = /^\d{1,10}(\.\d{1,2})?$/

export function validatePriceInput(value) {
  const price = String(value ?? '').trim()
  if (!price) return { error: 'Enter a price.' }
  if (!PRICE_PATTERN.test(price)) {
    return { error: 'Use digits with at most two decimal places, for example 149.90.' }
  }
  if (!/[1-9]/.test(price)) return { error: 'The price must be greater than zero.' }
  return { price }
}

// Prices arrive as Prisma Decimal strings ("149.9"); pad to two decimals without floats.
export function toFixedPrice(value) {
  const [whole, fraction = ''] = String(value).split('.')
  return `${whole}.${(fraction + '00').slice(0, 2)}`
}

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(path, { credentials: 'same-origin', ...options })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The pricing service is unavailable. Please try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(data?.error || 'The pricing request failed. Please try again.')
    error.status = response.status
    error.code = data?.code
    error.product = data?.product
    throw error
  }
  return data
}

export function listPricingProducts(signal) {
  return request('/api/admin/catalog/pricing', { method: 'GET', signal })
}

export function updateProductPrice(productId, price, previousPrice) {
  return request(`/api/admin/catalog/products/${encodeURIComponent(productId)}/price`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ price, previousPrice }),
  })
}
