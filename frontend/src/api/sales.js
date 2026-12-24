// SCRUM-40 / SCRUM-41 sales-manager reads. Never cached: every request goes to
// the API with the session cookie, so a signed-out or switched account sees
// a fresh 401/403 instead of another user's figures.

async function request(path, signal) {
  let response
  try {
    response = await fetch(path, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The sales service is unavailable. Please try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = new Error(data?.error || 'Sales information could not be loaded. Please try again.')
    error.status = response.status
    error.code = data?.code
    throw error
  }
  return data
}

export function listSalesInvoices({ from, to, page = 1, limit = 25 }, signal) {
  const query = new URLSearchParams({ from, to, page: String(page), limit: String(limit) })
  return request('/api/sales/invoices?' + query, signal)
}

export function getSalesInvoice(invoiceNumber, signal) {
  return request('/api/sales/invoices/' + encodeURIComponent(invoiceNumber), signal)
}

export function salesInvoicePdfUrl(invoiceNumber) {
  return '/api/sales/invoices/' + encodeURIComponent(invoiceNumber) + '/pdf'
}

export function getSalesReport({ from, to }, signal) {
  return request('/api/sales/reports?' + new URLSearchParams({ from, to }), signal)
}
