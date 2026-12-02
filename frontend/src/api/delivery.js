async function parseJson(response) {
  return response.json().catch(() => null)
}

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The delivery service is unavailable. Please try again.')
  }

  const data = await parseJson(response)
  if (!response.ok) {
    const error = new Error(data?.error || 'Delivery request failed. Please try again.')
    error.status = response.status
    error.code = data?.code
    throw error
  }
  return data
}

export function listDeliveries(signal) {
  return request('/api/deliveries', { method: 'GET', signal })
}

export function updateDeliveryStatus(orderId, status) {
  return request(`/api/deliveries/${encodeURIComponent(orderId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
}
