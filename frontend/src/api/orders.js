async function request(path, signal, method = 'GET') {
  let response

  try {
    response = await fetch(path, {
      method,
      ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
      credentials: 'same-origin',
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The order history service is unavailable. Please try again.')
  }

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(data?.error || 'Order history could not be retrieved.')
    error.status = response.status
    throw error
  }

  if (data === null || typeof data !== 'object') {
    throw new Error('Unexpected response from the order history service.')
  }

  return data
}

export function listOrders(signal) {
  return request('/api/orders', signal)
}

export function getOrder(orderId, signal) {
  return request(`/api/orders/${encodeURIComponent(orderId)}`, signal)
}

export async function cancelOrder(orderId, signal) {
  const receipt = await request(`/api/orders/${encodeURIComponent(orderId)}/cancel`, signal, 'POST')
  if (receipt.orderId !== orderId || receipt.status !== 'cancelled') {
    throw new Error('Unexpected cancellation response. Refresh your orders and try again.')
  }
  return receipt
}
