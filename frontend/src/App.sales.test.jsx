// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'

const accounts = {
  SALES_MANAGER: { id: 21, name: 'Sam Sales', email: 'sales@example.test', role: 'SALES_MANAGER' },
  PRODUCT_MANAGER: { id: 9, name: 'Pat Manager', email: 'pat@example.test', role: 'PRODUCT_MANAGER' },
  CUSTOMER: { id: 1, name: 'Ada Example', email: 'ada@example.test', role: 'CUSTOMER' },
  SUPPORT_AGENT: { id: 4, name: 'Sue Support', email: 'sue@example.test', role: 'SUPPORT_AGENT' },
}

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

function mockApi(user) {
  const fetchMock = vi.fn(async (url) => {
    if (url === '/api/auth/me') return user ? reply({ user }) : reply({}, 401)
    if (url === '/api/admin/catalog/pricing') return reply([])
    if (url === '/api/admin/catalog/products') return reply([])
    if (url.startsWith('/api/categories')) return reply([])
    if (url.startsWith('/api/products')) return reply([])
    if (url === '/api/favorites') return reply([])
    if (url.startsWith('/api/sales/reports?')) return reply({ from: '2026-12-01', to: '2026-12-01', timeZone: 'Europe/Istanbul', currency: 'TRY', cost: { rate: '0.50' }, totals: { grossRevenue: '0.00', voidedRevenue: '0.00', refundedRevenue: '0.00', netRevenue: '0.00', soldCost: '0.00', reversedCost: '0.00', netCost: '0.00', profit: '0.00', counts: { orders: 0, voids: 0, refunds: 0 } }, days: [] })
    if (url.startsWith('/api/sales/invoices?')) return reply({ from: '2026-12-01', to: '2026-12-24', timeZone: 'Europe/Istanbul', page: 1, limit: 25, total: 0, totalPages: 0, invoices: [] })
    throw new Error(`Unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function openPage(path) {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

beforeEach(() => localStorage.clear())

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows the pricing page and sales navigation to sales managers', async () => {
  const fetchMock = mockApi(accounts.SALES_MANAGER)
  openPage('/sales')
  expect(await screen.findByRole('heading', { name: 'Pricing' })).toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: 'Sales management' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/sales')
  expect(screen.queryByRole('link', { name: 'Inventory' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Cart with/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Live support' })).not.toBeInTheDocument()
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/admin/catalog/pricing', expect.any(Object)))
})

it.each(['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT'])('redirects %s away from /sales', async (role) => {
  const fetchMock = mockApi(accounts[role])
  openPage('/sales')
  expect(await screen.findByText(accounts[role].name)).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Pricing' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Pricing' })).not.toBeInTheDocument()
  expect(fetchMock).not.toHaveBeenCalledWith('/api/admin/catalog/pricing', expect.anything())
})

it('keeps the product manager navigation unchanged', async () => {
  mockApi(accounts.PRODUCT_MANAGER)
  openPage('/admin')
  expect(await screen.findByRole('navigation', { name: 'Store management' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Inventory' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Pricing' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Live support' })).not.toBeInTheDocument()
})

it('sends guests to the login page', async () => {
  mockApi(null)
  openPage('/sales')
  expect(await screen.findByRole('button', { name: /sign in|log in/i })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Pricing' })).not.toBeInTheDocument()
})

it('links sales managers to the invoice workspace', async () => {
  const fetchMock = mockApi(accounts.SALES_MANAGER)
  openPage('/sales/invoices')
  expect(await screen.findByRole('heading', { name: 'Invoices' })).toBeInTheDocument()
  const nav = screen.getByRole('navigation', { name: 'Sales management' })
  for (const [name, href] of [['Pricing', '/sales'], ['Returns', '/sales/returns'], ['Invoices', '/sales/invoices'], ['Reports', '/sales/reports']]) {
    expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href)
  }
  expect(await screen.findByText(/No invoices between/)).toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([url]) => url.startsWith('/api/sales/invoices?'))).toBe(true)
})

it.each(['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT'])('keeps %s out of /sales/invoices', async (role) => {
  const fetchMock = mockApi(accounts[role])
  openPage('/sales/invoices')
  expect(await screen.findByText(accounts[role].name)).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Invoices' })).not.toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([url]) => url.startsWith('/api/sales/'))).toBe(false)
})

it('opens the report for sales managers and keeps other roles out', async () => {
  const fetchMock = mockApi(accounts.SALES_MANAGER)
  openPage('/sales/reports')
  expect(await screen.findByRole('heading', { name: 'Revenue and profit' })).toBeInTheDocument()
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.startsWith('/api/sales/reports?'))).toBe(true))
  cleanup()
  for (const role of ['CUSTOMER', 'PRODUCT_MANAGER', 'SUPPORT_AGENT']) {
    const denied = mockApi(accounts[role])
    openPage('/sales/reports')
    expect(await screen.findByText(accounts[role].name)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Revenue and profit' })).not.toBeInTheDocument()
    expect(denied.mock.calls.some(([url]) => url.startsWith('/api/sales/'))).toBe(false)
    cleanup()
    vi.unstubAllGlobals()
  }
})
