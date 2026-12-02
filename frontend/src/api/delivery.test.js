import { afterEach, expect, it, vi } from 'vitest'
import { listDeliveries, updateDeliveryStatus } from './delivery.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('lists deliveries from GET /api/deliveries', async () => {
  const deliveries = [
    {
      orderId: 12,
      customerName: 'Ada',
      deliveryAddress: 'Street 1',
      status: 'processing',
      items: [],
    },
  ]

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => deliveries,
  }))
  vi.stubGlobal('fetch', fetchMock)

  await expect(listDeliveries()).resolves.toEqual(deliveries)
  expect(fetchMock).toHaveBeenCalledWith('/api/deliveries', {
    credentials: 'same-origin',
    method: 'GET',
    signal: undefined,
  })
})

it('patches the next delivery status for an order', async () => {
  const body = {
    orderId: 12,
    status: 'in-transit',
    updatedAt: '2026-12-02T10:00:00Z',
  }

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => body,
  }))
  vi.stubGlobal('fetch', fetchMock)

  await expect(updateDeliveryStatus(12, 'in-transit')).resolves.toEqual(body)
  expect(fetchMock).toHaveBeenCalledWith('/api/deliveries/12/status', {
    credentials: 'same-origin',
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'in-transit' }),
  })
})

it('surfaces API errors without changing status client-side', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: false,
    status: 409,
    json: async () => ({
      error: 'Order status has changed or transition is not allowed.',
      code: 'INVALID_STATUS_TRANSITION',
    }),
  })))

  await expect(updateDeliveryStatus(12, 'delivered')).rejects.toMatchObject({
    message: 'Order status has changed or transition is not allowed.',
    status: 409,
    code: 'INVALID_STATUS_TRANSITION',
  })
})
