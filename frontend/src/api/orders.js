async function request(path, signal) {
  let response

  try {
    response = await fetch(path, {
      method: 'GET',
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

  if (!Array.isArray(data) && (data === null || typeof data !== 'object')) {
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
