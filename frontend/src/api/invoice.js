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

    throw new Error(
      'The invoice service is unavailable. Please try again.'
    )
  }

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(
      data?.error || 'Invoice could not be retrieved.'
    )

    error.status = response.status
    throw error
  }

  if (!data) {
    throw new Error('Unexpected response from the invoice service.')
  }

  return data
}

export function getInvoice(invoiceNumber, signal) {
  return request(
    `/api/invoices/${encodeURIComponent(invoiceNumber)}`,
    signal
  )
}

export async function getOrderInvoice(orderId, signal) {
  const order = await request(
    `/api/orders/${encodeURIComponent(orderId)}`,
    signal
  )

  if (!order.invoiceNumber) {
    throw new Error('Invoice information is unavailable.')
  }

  return getInvoice(order.invoiceNumber, signal)
}

export function getInvoicePdfUrl(invoiceNumber) {
  return `/api/invoices/${encodeURIComponent(invoiceNumber)}/pdf`
}
