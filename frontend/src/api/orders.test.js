import { afterEach, expect, it, vi } from 'vitest'
import { cancelOrder, getOrder, listOrders } from './orders.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('lists the signed-in customer orders from GET /api/orders', async () => {
  const orders = [
    {
      orderId: 12,
      status: 'processing',
      total: '21.00',
      invoiceNumber: 'INV-12',
      items: [],
    },
  ]

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => orders,
  }))
  vi.stubGlobal('fetch', fetchMock)

  await expect(listOrders()).resolves.toEqual(orders)
  expect(fetchMock).toHaveBeenCalledWith('/api/orders', {
    method: 'GET',
    credentials: 'same-origin',
    signal: undefined,
  })
})

it('loads one order detail for invoice navigation', async () => {
  const order = {
    orderId: 12,
    status: 'delivered',
    invoiceNumber: 'INV-12',
  }

  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => order,
  })))

  await expect(getOrder(12)).resolves.toEqual(order)
})

it('surfaces auth failures so the history page can send the user to login', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: 'Authentication required.' }),
  })))

  await expect(listOrders()).rejects.toMatchObject({
    message: 'Authentication required.',
    status: 401,
  })
})

it('cancels with only the path ID and validates the returned receipt', async () => {
  const receipt = { orderId: 12, status: 'cancelled' }
  const signal = new AbortController().signal
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => receipt })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...receipt, orderId: 13 }) })
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'Order already shipped.' }) })
  vi.stubGlobal('fetch', fetchMock)
  await expect(cancelOrder(12, signal)).resolves.toEqual(receipt)
  expect(fetchMock).toHaveBeenCalledWith('/api/orders/12/cancel', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: '{}', signal,
  })
  await expect(cancelOrder(12)).rejects.toThrow('Unexpected cancellation response')
  await expect(cancelOrder(12)).rejects.toMatchObject({ status: 409, message: 'Order already shipped.' })
})
