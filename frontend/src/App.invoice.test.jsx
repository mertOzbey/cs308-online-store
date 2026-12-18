// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'
import { formatPrice } from './utils/productFormat.js'
import { saveGuestCart } from './utils/cartStorage.js'

const customer = {
  id: 1,
  name: 'Ada Example',
  email: 'ada@example.test',
  role: 'CUSTOMER',
}

const invoice = {
  invoiceNumber: 'INV-7001',
  orderId: 7001,
  customerId: 1,
  purchasedAt: '2026-12-01T12:00:00Z',
  currency: 'TRY',
  customer: {
    name: customer.name,
    email: customer.email,
    deliveryAddress: 'Test Street 1',
  },
  items: [
    {
      productId: 1,
      name: 'Lipstick',
      quantity: 2,
      unitPrice: '125.50',
      lineTotal: '251.00',
    },
    {
      productId: 2,
      name: 'Face cream',
      quantity: 1,
      unitPrice: '39.90',
      lineTotal: '39.90',
    },
  ],
  total: '290.90',
}

const invoicePath = '/orders/7001/invoice'

function reply(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function mockApi(options = {}) {
  const fetchMock = vi.fn(async (url) => {
    if (url === '/api/auth/me') {
      return options.guest
        ? reply({}, 401)
        : reply({ user: customer })
    }

    if (url === '/api/auth/logout') {
      return reply(null, 204)
    }

    if (url === '/api/orders/7001') {
      return reply({
        orderId: 7001,
        invoiceNumber: invoice.invoiceNumber,
      })
    }

    if (url === '/api/invoices/INV-7001') {
      return options.invoiceResponse
        ? options.invoiceResponse()
        : reply(invoice)
    }

    if (url === '/api/checkout') {
      return reply({
        payment: { status: 'approved' },
        order: { orderId: 7001 },
      }, 201)
    }

    throw new Error(`Unexpected request: ${url}`)
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function openPage(path = invoicePath) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  )
}

async function expectInvoice() {
  expect(
    await screen.findByRole('heading', {
      name: invoice.invoiceNumber,
    })
  ).toBeInTheDocument()

  expect(
    screen.getByText(formatPrice(invoice.total))
  ).toBeInTheDocument()
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

it('displays invoice data returned by the API', async () => {
  const fetchMock = mockApi()
  openPage()

  await expectInvoice()

  expect(screen.getByText(customer.email))
    .toBeInTheDocument()

  expect(screen.getByText('Test Street 1'))
    .toBeInTheDocument()

  expect(screen.getByText('Lipstick'))
    .toBeInTheDocument()

  expect(screen.getByText('Face cream'))
    .toBeInTheDocument()

  expect(screen.getByText('1 December 2026'))
    .toBeInTheDocument()

  expect(screen.getByText(formatPrice('125.50')))
    .toBeInTheDocument()

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/orders/7001',
    expect.objectContaining({
      credentials: 'same-origin',
    })
  )

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/invoices/INV-7001',
    expect.objectContaining({
      credentials: 'same-origin',
    })
  )
})

it('provides the correct PDF invoice link', async () => {
  mockApi()
  openPage()

  await expectInvoice()

  expect(
    screen.getByRole('link', {
      name: 'View PDF invoice',
    })
  ).toHaveAttribute(
    'href',
    '/api/invoices/INV-7001/pdf'
  )
})

it('shows a loading state while fetching the invoice', async () => {
  let resolveInvoice

  const pending = new Promise(resolve => {
    resolveInvoice = resolve
  })

  mockApi({
    invoiceResponse: () => pending,
  })

  openPage()

  expect(
    await screen.findByText('Loading invoice...')
  ).toBeInTheDocument()

  resolveInvoice(reply(invoice))

  await expectInvoice()
})

it('shows an access error without exposing invoice data', async () => {
  mockApi({
    invoiceResponse: () =>
      reply({ error: 'Invoice not found.' }, 404),
  })

  openPage()

  expect(
    await screen.findByRole('alert')
  ).toHaveTextContent('Invoice not found.')

  expect(
    screen.queryByText(invoice.invoiceNumber)
  ).not.toBeInTheDocument()
})

it('allows retry after an invoice request fails', async () => {
  const invoiceResponse = vi.fn()
    .mockResolvedValueOnce(
      reply({ error: 'Service unavailable.' }, 503)
    )
    .mockResolvedValueOnce(reply(invoice))

  mockApi({ invoiceResponse })
  openPage()

  expect(
    await screen.findByRole('alert')
  ).toHaveTextContent('Service unavailable.')

  fireEvent.click(
    screen.getByRole('button', { name: 'Try again' })
  )

  await expectInvoice()

  expect(invoiceResponse).toHaveBeenCalledTimes(2)
})

it('redirects unauthenticated users to login', async () => {
  const fetchMock = mockApi({ guest: true })
  openPage()

  expect(
    await screen.findByRole('heading', {
      name: 'Welcome back',
    })
  ).toBeInTheDocument()

  expect(
    fetchMock.mock.calls.some(([url]) =>
      url.startsWith('/api/invoices/')
    )
  ).toBe(false)
})

it('redirects successful checkout to the shared invoice', async () => {
  saveGuestCart([
    {
      product: {
        id: 1,
        name: 'Lipstick',
        price: '999.00',
        stockQuantity: 5,
      },
      quantity: 1,
    },
  ])

  const fetchMock = mockApi()
  openPage('/checkout')

  const card = await screen.findByLabelText('Test card number')

  fireEvent.change(card, {
    target: { value: '4242 4242 4242 4242' },
  })

  fireEvent.click(
    screen.getByRole('button', { name: 'Pay now' })
  )

  await expectInvoice()

  expect(
    screen.getByRole('link', {
      name: 'Cart with 0 items',
    })
  ).toBeInTheDocument()

  expect(
    fetchMock.mock.calls.some(([url]) =>
      url === '/api/orders/7001'
    )
  ).toBe(true)

  expect(
    screen.queryByText(formatPrice('999.00'))
  ).not.toBeInTheDocument()
})
