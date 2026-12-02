const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: 'same-origin',
    ...options,
  })

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(
      data?.error || 'Request failed. Please try again.'
    )
    error.status = response.status
    throw error
  }

  if (data === null) {
    throw new Error('Unexpected response from the server.')
  }

  return data
}

function productPath(productId) {
  return `/api/products/${encodeURIComponent(productId)}`
}

export function fetchProductDetail(productId, signal) {
  return request(productPath(productId), { signal })
}

export function fetchApprovedComments(productId, signal) {
  return request(`${productPath(productId)}/comments`, {
    signal,
  })
}

export function submitReview(productId, review) {
  return request(`${productPath(productId)}/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(review),
  })
}

export async function fetchReviewEligibility(productId, signal) {
  const orders = await request('/api/orders', { signal })

  return orders.some((order) =>
    order.status === 'delivered' &&
    order.items.some(
      (item) => String(item.productId) === String(productId)
    )
  )
}
