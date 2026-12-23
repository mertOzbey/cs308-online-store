async function request(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(path, {
    method, credentials: 'same-origin', signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = new Error(data?.error || 'Returns are unavailable. Please try again.')
    error.status = response.status
    throw error
  }
  return data
}
export const getReturns = (orderId, signal) => request('/api/orders/' + orderId + '/returns', { signal })
export const submitReturn = (orderId, body, signal) => request('/api/orders/' + orderId + '/returns', { method: 'POST', body, signal })
export const listSalesReturns = (status, signal) => request('/api/sales/returns' + (status ? '?status=' + encodeURIComponent(status) : ''), { signal })
export const decideReturn = (id, decision, reason, signal) => request('/api/sales/returns/' + id + '/decision', { method: 'PATCH', body: { decision, reason }, signal })
export const receiveReturn = (id, signal) => request('/api/sales/returns/' + id + '/receive', { method: 'POST', signal })
export const refundReturn = (id, signal) => request('/api/sales/returns/' + id + '/refund', { method: 'POST', body: {}, signal })
