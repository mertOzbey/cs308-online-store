// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import SalesInvoicesPage from './SalesInvoicesPage.jsx'

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const summary = (number, overrides = {}) => ({
  invoiceNumber: number, orderId: Number(number.slice(4)), purchasedAt: '2026-12-01T21:30:00.000Z',
  status: 'processing', currency: 'TRY', total: '75.00', itemCount: 1,
  customer: { name: 'Ada', email: 'ada@example.test' }, ...overrides,
})
const page = (invoices, overrides = {}) => ({
  from: '2026-11-25', to: '2026-12-24', timeZone: 'Europe/Istanbul', page: 1, limit: 25,
  total: invoices.length, totalPages: invoices.length ? 1 : 0, invoices, ...overrides,
})
const detail = {
  invoiceNumber: 'INV-17', orderId: 17, purchasedAt: '2026-12-01T21:30:00.000Z', currency: 'TRY',
  customer: { name: 'Ada', email: 'ada@example.test', deliveryAddress: 'Moda Street 4' },
  items: [{ productId: 5, name: 'Lamp', quantity: 1, unitPrice: '75.00', lineTotal: '75.00' }],
  total: '75.00', status: 'delivered',
}
let routes
let calls

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:00:00Z') })
  calls = []
  routes = { list: () => reply(page([summary('INV-17'), summary('INV-18', { customer: { name: 'Bob', email: 'bob@example.test' } })])),
    detail: () => reply(detail) }
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    calls.push({ url, options })
    if (url.startsWith('/api/sales/invoices?')) return routes.list(new URL(url, 'http://x').searchParams)
    if (url === '/api/sales/invoices/INV-17') return routes.detail()
    throw new Error(`Unexpected request: ${url}`)
  }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const listCalls = () => calls.filter(call => call.url.startsWith('/api/sales/invoices?'))

it('loads the last 30 Istanbul days uncached and lists both customers', async () => {
  render(<SalesInvoicesPage />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading invoices')
  expect(await screen.findByText('2 invoices from 2026-11-25 to 2026-12-24 · page 1 of 1')).toBeInTheDocument()
  const [call] = listCalls()
  expect(call.url).toBe('/api/sales/invoices?from=2026-11-25&to=2026-12-24&page=1&limit=25')
  expect(call.options).toMatchObject({ cache: 'no-store', credentials: 'same-origin' })
  expect(screen.getByLabelText('From')).toHaveValue('2026-11-25')
  expect(screen.getByLabelText('To')).toHaveValue('2026-12-24')
  const rows = screen.getAllByRole('row').slice(1)
  expect(within(rows[0]).getByText('Ada')).toBeInTheDocument()
  expect(within(rows[1]).getByText('Bob')).toBeInTheDocument()
  // 21:30 UTC on 1 December is 00:30 on 2 December in Istanbul.
  expect(within(rows[0]).getByText(/2 Dec 2026, 00:30/)).toBeInTheDocument()
})

it('validates real dates and order before asking the API', async () => {
  render(<SalesInvoicesPage />)
  await screen.findByText(/2 invoices/)
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show invoices' }))
  expect(screen.getByRole('alert')).toHaveTextContent('The start date must be on or before the end date.')
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-01-01' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show invoices' }))
  expect(screen.getByRole('alert')).toHaveTextContent('at most 366 days')
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show invoices' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a valid start and end date.')
  expect(listCalls()).toHaveLength(1)

  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } })
  fireEvent.change(screen.getByLabelText('Per page'), { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show invoices' }))
  await waitFor(() => expect(listCalls()).toHaveLength(2))
  expect(listCalls()[1].url).toBe('/api/sales/invoices?from=2026-12-01&to=2026-12-01&page=1&limit=50')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('pages through results with the server total', async () => {
  routes.list = (params) => reply(page([summary(params.get('page') === '1' ? 'INV-17' : 'INV-30')],
    { total: 26, totalPages: 2, page: Number(params.get('page')) }))
  render(<SalesInvoicesPage />)
  expect(await screen.findByText('26 invoices from 2026-11-25 to 2026-12-24 · page 1 of 2')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  expect(await screen.findByText(/page 2 of 2/)).toBeInTheDocument()
  expect(listCalls()[1].url).toContain('page=2')
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  expect(screen.getByText('INV-30')).toBeInTheDocument()
})

it('opens the purchase snapshot with print, open and download PDF actions', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  render(<SalesInvoicesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'View invoice INV-17' }))
  const panel = await screen.findByRole('region', { name: 'Invoice INV-17' })
  expect(await within(panel).findByText('Moda Street 4')).toBeInTheDocument()
  const item = within(panel).getByRole('row', { name: /Lamp/ })
  expect(item).toHaveTextContent('75,00')
  expect(within(panel).getByText('Status: Delivered')).toBeInTheDocument()
  expect(calls.find(call => call.url === '/api/sales/invoices/INV-17').options.cache).toBe('no-store')
  expect(within(panel).getByRole('link', { name: 'Open PDF' })).toHaveAttribute('href', '/api/sales/invoices/INV-17/pdf')
  expect(within(panel).getByRole('link', { name: 'Open PDF' })).toHaveAttribute('target', '_blank')
  expect(within(panel).getByRole('link', { name: 'Download PDF' })).toHaveAttribute('download', 'sulina-invoice-INV-17.pdf')
  fireEvent.click(within(panel).getByRole('button', { name: 'Print invoice' }))
  expect(print).toHaveBeenCalledTimes(1)
  fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('region', { name: 'Invoice INV-17' })).not.toBeInTheDocument()
})

it('shows empty, retryable error and permission states', async () => {
  routes.list = () => reply({ error: 'Invoice information is temporarily unavailable.' }, 503)
  render(<SalesInvoicesPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Invoice information is temporarily unavailable.')
  routes.list = () => reply(page([]))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No invoices between 2026-11-25 and 2026-12-24.')).toBeInTheDocument()
  cleanup()

  routes.list = () => reply({ error: 'Access is not permitted.' }, 403)
  render(<SalesInvoicesPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Only sales managers can view invoices.')
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
})
