import { afterEach, expect, it, vi } from 'vitest'
import { getOrder, listOrders } from './orders.js'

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
