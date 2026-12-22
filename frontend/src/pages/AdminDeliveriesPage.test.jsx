// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import AdminDeliveriesPage from './AdminDeliveriesPage.jsx'
import * as deliveryApi from '../api/delivery.js'

vi.mock('../api/delivery.js', () => ({
  listDeliveries: vi.fn(),
  updateDeliveryStatus: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const deliveries = [
  {
    orderId: 101,
    customerName: 'Ada Example',
    deliveryAddress: 'Test Street 1',
    purchasedAt: '2026-12-01T12:00:00Z',
    status: 'processing',
    items: [{ productId: 1, name: 'Lipstick', quantity: 2 }],
  },
  {
    orderId: 102,
    customerName: 'Bea Example',
    deliveryAddress: 'Test Street 2',
    purchasedAt: '2026-12-01T13:00:00Z',
    status: 'in-transit',
    items: [{ productId: 2, name: 'Cream', quantity: 1 }],
  },
  {
    orderId: 103,
    customerName: 'Cara Example',
    deliveryAddress: 'Test Street 3',
    purchasedAt: '2026-12-01T14:00:00Z',
    status: 'delivered',
    items: [{ productId: 3, name: 'Serum', quantity: 1 }],
  },
]

it('lists deliveries and only shows the next allowed action', async () => {
  deliveryApi.listDeliveries.mockResolvedValue(deliveries)

  render(<AdminDeliveriesPage />)

  expect(await screen.findByText('Order #101')).toBeInTheDocument()
  expect(screen.getByText('Order #102')).toBeInTheDocument()
  expect(screen.getByText('Order #103')).toBeInTheDocument()

  expect(
    screen.getByRole('button', { name: 'Mark in transit' })
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Mark delivered' })
  ).toBeInTheDocument()
  expect(
    screen.getAllByRole('button', { name: /Mark/ })
  ).toHaveLength(2)
})

it('waits for the API before refreshing status after a successful update', async () => {
  let resolveUpdate
  deliveryApi.listDeliveries
    .mockResolvedValueOnce(deliveries)
    .mockResolvedValueOnce([
      { ...deliveries[0], status: 'in-transit' },
      deliveries[1],
      deliveries[2],
    ])
  deliveryApi.updateDeliveryStatus.mockImplementation(
    () => new Promise((resolve) => {
      resolveUpdate = resolve
    })
  )

  render(<AdminDeliveriesPage />)

  const button = await screen.findByRole('button', {
    name: 'Mark in transit',
  })
  fireEvent.click(button)

  expect(button).toHaveTextContent('Updating…')
  expect(button).toBeDisabled()
  expect(deliveryApi.updateDeliveryStatus).toHaveBeenCalledWith(
    101,
    'in-transit'
  )

  resolveUpdate({
    orderId: 101,
    status: 'in-transit',
    updatedAt: '2026-12-02T10:00:00Z',
  })

  await waitFor(() => {
    expect(
      screen.getByTestId('delivery-101')
    ).toHaveTextContent('In transit')
  })
})

it('keeps the previous status when the update fails', async () => {
  deliveryApi.listDeliveries.mockResolvedValue(deliveries)
  deliveryApi.updateDeliveryStatus.mockRejectedValue(
    Object.assign(new Error('Order status has changed or transition is not allowed.'), {
      status: 409,
    })
  )

  render(<AdminDeliveriesPage />)

  fireEvent.click(
    await screen.findByRole('button', { name: 'Mark in transit' })
  )

  expect(
    await screen.findByRole('alert')
  ).toHaveTextContent('Order status has changed or transition is not allowed.')
  expect(screen.getByTestId('delivery-101')).toHaveTextContent('Processing')
  expect(deliveryApi.listDeliveries).toHaveBeenCalledTimes(1)
  deliveryApi.listDeliveries.mockResolvedValue([{ ...deliveries[0], status: 'cancelled' }])
  fireEvent.click(screen.getByRole('button', { name: 'Refresh deliveries' }))
  expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Mark/ })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'View invoice PDF' })).toBeInTheDocument()
})
