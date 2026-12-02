// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import OrdersPage from './OrdersPage.jsx'
import * as ordersApi from '../api/orders.js'
import { formatPrice } from '../utils/productFormat.js'

vi.mock('../api/orders.js', () => ({
  listOrders: vi.fn(),
  getOrder: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const orders = [
  {
    orderId: 101,
    purchasedAt: '2026-12-01T12:00:00Z',
    status: 'processing',
    currency: 'TRY',
    total: '21.00',
    invoiceNumber: 'INV-101',
    items: [{ productId: 1, name: 'Lipstick', quantity: 2 }],
  },
  {
    orderId: 102,
    purchasedAt: '2026-12-01T13:00:00Z',
    status: 'in-transit',
    currency: 'TRY',
    total: '39.90',
    invoiceNumber: 'INV-102',
    items: [{ productId: 2, name: 'Cream', quantity: 1 }],
  },
]

function renderPage() {
  return render(
    <MemoryRouter>
      <OrdersPage />
    </MemoryRouter>
  )
}

it('lists order number, date, products, total, status and invoice link', async () => {
  ordersApi.listOrders.mockResolvedValue(orders)

  renderPage()

  expect(await screen.findByText('Order #101')).toBeInTheDocument()
  expect(screen.getByText('Order #102')).toBeInTheDocument()
  expect(screen.getByText('Lipstick × 2')).toBeInTheDocument()
  expect(screen.getByText('Cream × 1')).toBeInTheDocument()
  expect(screen.getByText(formatPrice('21.00'))).toBeInTheDocument()
  expect(screen.getByTestId('order-101')).toHaveTextContent('Processing')
  expect(screen.getByTestId('order-102')).toHaveTextContent('In transit')

  const invoiceLinks = screen.getAllByRole('link', { name: 'View invoice' })
  expect(invoiceLinks[0]).toHaveAttribute('href', '/orders/101/invoice')
  expect(invoiceLinks[1]).toHaveAttribute('href', '/orders/102/invoice')
})

it('shows an empty state when the customer has no purchases', async () => {
  ordersApi.listOrders.mockResolvedValue([])

  renderPage()

  expect(
    await screen.findByText('You have no orders yet.')
  ).toBeInTheDocument()
})

it('shows a sign-in link when the session is lost', async () => {
  ordersApi.listOrders.mockRejectedValue(
    Object.assign(new Error('Authentication required.'), { status: 401 })
  )

  renderPage()

  expect(
    await screen.findByRole('alert')
  ).toHaveTextContent('Authentication required.')
  expect(
    screen.getByRole('link', { name: 'Sign in' })
  ).toHaveAttribute('href', '/login')
})

it('refreshes live status after a successful retry', async () => {
  ordersApi.listOrders
    .mockRejectedValueOnce(new Error('Order history could not be retrieved.'))
    .mockResolvedValueOnce([
      { ...orders[0], status: 'delivered' },
    ])

  renderPage()

  fireEvent.click(
    await screen.findByRole('button', { name: 'Try again' })
  )

  await waitFor(() => {
    expect(screen.getByTestId('order-101')).toHaveTextContent('Delivered')
  })
  expect(
    screen.getByRole('link', { name: 'View invoice' })
  ).toHaveAttribute('href', '/orders/101/invoice')
})
