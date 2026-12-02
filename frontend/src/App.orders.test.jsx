// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'

const alice = {
  id: 1,
  name: 'Alice Example',
  email: 'alice@example.test',
  role: 'CUSTOMER',
}

const bob = {
  id: 2,
  name: 'Bob Example',
  email: 'bob@example.test',
  role: 'CUSTOMER',
}

const aliceOrders = [
  {
    orderId: 101,
    purchasedAt: '2026-12-01T12:00:00Z',
    status: 'processing',
    currency: 'TRY',
    total: '21.00',
    invoiceNumber: 'INV-101',
    items: [{ productId: 1, name: 'Lipstick', quantity: 2 }],
  },
]

const bobOrders = [
  {
    orderId: 202,
    purchasedAt: '2026-12-01T14:00:00Z',
    status: 'delivered',
    currency: 'TRY',
    total: '39.90',
    invoiceNumber: 'INV-202',
    items: [{ productId: 2, name: 'Cream', quantity: 1 }],
  },
]

function reply(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function mockApi(initialUser) {
  let currentUser = initialUser

  const fetchMock = vi.fn(async (url) => {
    if (url === '/api/auth/me') {
      return currentUser
        ? reply({ user: currentUser })
        : reply({}, 401)
    }

    if (url === '/api/orders') {
      if (!currentUser) return reply({ error: 'Authentication required.' }, 401)
      if (currentUser.id === alice.id) return reply(aliceOrders)
      if (currentUser.id === bob.id) return reply(bobOrders)
      return reply([])
    }

    if (url === '/api/categories' || String(url).startsWith('/api/categories?')) {
      return reply([])
    }

    if (url === '/api/auth/logout') {
      currentUser = null
      return reply(null, 204)
    }

    throw new Error(`Unexpected request: ${url}`)
  })

  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    setUser(user) {
      currentUser = user
    },
  }
}

function openPage(path = '/orders') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows the Orders nav link and history for a signed-in customer', async () => {
  mockApi(alice)
  openPage()

  expect(
    await screen.findByRole('heading', { name: 'Order history' })
  ).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Orders' })).toBeInTheDocument()
  expect(await screen.findByText('Order #101')).toBeInTheDocument()
})

it('hides Orders from guests and sends them to login', async () => {
  mockApi(null)
  openPage('/orders')

  expect(
    await screen.findByRole('heading', { name: /Sign in|Log in|Welcome/i })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'Orders' })
  ).not.toBeInTheDocument()
})

it('reloads history when the signed-in account changes', async () => {
  const api = mockApi(alice)
  openPage('/orders')

  expect(await screen.findByText('Order #101')).toBeInTheDocument()
  expect(screen.queryByText('Order #202')).not.toBeInTheDocument()

  api.setUser(bob)
  cleanup()
  openPage('/orders')

  await waitFor(() => {
    expect(screen.getByText('Order #202')).toBeInTheDocument()
  })
  expect(screen.queryByText('Order #101')).not.toBeInTheDocument()
  expect(screen.getByTestId('order-202')).toHaveTextContent('Delivered')
})
