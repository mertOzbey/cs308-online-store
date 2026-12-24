async function request(path, options = {}) {
  let response
  try {
    response = await fetch(path, { credentials: 'same-origin', ...options })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The discount service is unavailable. Please try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(data?.error || 'The discount request failed. Please try again.')
    error.status = response.status
    error.code = data?.code
    error.productId = data?.productId
    error.campaignId = data?.campaignId
    error.currentPrice = data?.currentPrice
    throw error
  }
  return data
}

export function listDiscountCampaigns(signal) {
  return request('/api/admin/catalog/discounts', { method: 'GET', signal })
}

export function applyDiscountCampaign(body) {
  return request('/api/admin/catalog/discounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function endDiscountCampaign(campaignId) {
  return request(`/api/admin/catalog/discounts/${encodeURIComponent(campaignId)}/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
}