// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import OrdersPage from './OrdersPage.jsx'
import * as ordersApi from '../api/orders.js'
import { formatPrice } from '../utils/productFormat.js'

vi.mock('../api/orders.js', () => ({
  listOrders: vi.fn(),
  getOrder: vi.fn(),
  cancelOrder: vi.fn(),
}))

const dialogMethods = {
  showModal() { this.setAttribute('open', '') },
  close() { this.removeAttribute('open') },
}
const addedMethods = []
beforeAll(() => {
  for (const [name, method] of Object.entries(dialogMethods)) {
    if (typeof HTMLDialogElement.prototype[name] !== 'function') {
      Object.defineProperty(HTMLDialogElement.prototype, name, { value: method, configurable: true })
      addedMethods.push(name)
    }
  }
})
afterAll(() => addedMethods.forEach(name => Reflect.deleteProperty(HTMLDialogElement.prototype, name)))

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

function renderPage(canCancel = false) {
  return render(
    <MemoryRouter>
      <OrdersPage canCancel={canCancel} />
    </MemoryRouter>
  )
}

it('confirms cancellation, prevents duplicates while pending, and keeps the invoice', async () => {
  ordersApi.listOrders.mockResolvedValue(orders)
  let resolve
  ordersApi.cancelOrder.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  renderPage(true)

  const button = await screen.findByRole('button', { name: 'Cancel order' })
  fireEvent.click(button)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep order' }))
  expect(ordersApi.cancelOrder).not.toHaveBeenCalled()

  fireEvent.click(button)
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm cancellation' })
  fireEvent.click(confirm)
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(ordersApi.cancelOrder).toHaveBeenCalledTimes(1)
  expect(ordersApi.cancelOrder).toHaveBeenCalledWith(101, expect.any(AbortSignal))
  resolve({ orderId: 101, status: 'cancelled' })

  expect(await screen.findByText('Order #101 was cancelled.')).toBeInTheDocument()
  const card = within(screen.getByTestId('order-101'))
  expect(card.getByText('Cancelled')).toBeInTheDocument()
  expect(card.getByRole('link', { name: 'View invoice' })).toHaveAttribute('href', '/orders/101/invoice')
  expect(card.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('offers retry after a request failure and refresh after a delivery conflict', async () => {
  ordersApi.listOrders.mockResolvedValueOnce(orders).mockResolvedValueOnce([
    { ...orders[0], status: 'in-transit' },
  ])
  ordersApi.cancelOrder
    .mockRejectedValueOnce(new Error('Connection lost.'))
    .mockRejectedValueOnce(Object.assign(new Error('Only processing orders can be cancelled.'), { status: 409 }))
  renderPage(true)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost.')
  fireEvent.click(screen.getByRole('button', { name: 'Try cancellation again' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Only processing orders')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh orders' }))
  expect(await screen.findByText('In transit')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
})

it('aborts pending cancellation when the signed-in account changes', async () => {
  ordersApi.listOrders.mockResolvedValueOnce(orders).mockResolvedValueOnce([])
  let resolve
  ordersApi.cancelOrder.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const page = render(<MemoryRouter><OrdersPage key="owner" canCancel /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel order' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }))
  const [, signal] = ordersApi.cancelOrder.mock.calls[0]
  page.rerender(<MemoryRouter><OrdersPage key="other" canCancel /></MemoryRouter>)
  expect(signal.aborted).toBe(true)
  resolve({ orderId: 101, status: 'cancelled' })
  expect(await screen.findByText('You have no orders yet.')).toBeInTheDocument()
  expect(screen.queryByText('Order #101 was cancelled.')).not.toBeInTheDocument()
})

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
