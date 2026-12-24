// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import SalesPricingPage from './SalesPricingPage.jsx'

const awaiting = {
  id: 7, name: 'Rose Serum', model: 'RS-1', serialNumber: 'SER-7', price: '0', stockQuantity: 12,
  listingState: 'awaiting_price', category: { name: 'Skincare' },
}
const listed = {
  id: 3, name: 'Velvet Lipstick', model: 'VL-2', serialNumber: 'LIP-3', price: '149.5', stockQuantity: 40,
  listingState: 'listed', category: { name: 'Makeup' },
}

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
let listReply
let priceReplies
let priceRequests

beforeEach(() => {
  listReply = () => reply([awaiting, listed])
  priceReplies = []
  priceRequests = []
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url === '/api/admin/catalog/pricing') return listReply()
    if (url === '/api/admin/catalog/discounts' && options.method === 'GET') return reply([])
    if (url.startsWith('/api/admin/catalog/products/') && options.method === 'PUT') {
      priceRequests.push({ url, body: JSON.parse(options.body) })
      return priceReplies.shift()()
    }
    throw new Error(`Unexpected request: ${url}`)
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(<MemoryRouter><SalesPricingPage /></MemoryRouter>)
}

const card = (name) => screen.getByRole('heading', { name }).closest('li')

it('lists listed and awaiting products with serial, stock and status', async () => {
  renderPage()
  expect(screen.getByRole('status')).toHaveTextContent('Loading products')
  const serum = within(await screen.findByRole('heading', { name: 'Rose Serum' }).then((h) => h.closest('li')))
  expect(serum.getByText('Awaiting price')).toBeInTheDocument()
  expect(serum.getByText('Not priced yet')).toBeInTheDocument()
  expect(serum.getByText(/Serial SER-7/)).toBeInTheDocument()
  expect(serum.getByText('12')).toBeInTheDocument()
  expect(serum.getByRole('button', { name: 'Publish with price' })).toBeInTheDocument()
  const lipstick = within(card('Velvet Lipstick'))
  expect(lipstick.getByText('Listed')).toBeInTheDocument()
  expect(lipstick.getByText(/149,50/)).toBeInTheDocument()
  expect(lipstick.getByRole('button', { name: 'Update price' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Awaiting price (1)' })).toBeInTheDocument()
})

it('filters to products awaiting a price', async () => {
  renderPage()
  await screen.findByRole('heading', { name: 'Rose Serum' })
  fireEvent.click(screen.getByRole('button', { name: 'Awaiting price (1)' }))
  expect(screen.queryByRole('heading', { name: 'Velvet Lipstick' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Rose Serum' })).toBeInTheDocument()
})

it('shows an empty state when there is nothing to price', async () => {
  listReply = () => reply([])
  renderPage()
  expect(await screen.findByText('There are no products to price yet.')).toBeInTheDocument()
})

it('publishes an awaiting product with its first price', async () => {
  priceReplies.push(() => reply({ ...awaiting, price: '199.9', listingState: 'listed' }))
  renderPage()
  await screen.findByRole('heading', { name: 'Rose Serum' })
  const serum = within(card('Rose Serum'))
  fireEvent.change(serum.getByLabelText('First price (TRY)'), { target: { value: '199.90' } })
  fireEvent.click(serum.getByRole('button', { name: 'Publish with price' }))
  expect(await screen.findByText(/Rose Serum is now listed at/)).toBeInTheDocument()
  expect(priceRequests).toEqual([{ url: '/api/admin/catalog/products/7/price',
    body: { price: '199.90', previousPrice: '0.00' } }])
  expect(within(card('Rose Serum')).getByText('Listed')).toBeInTheDocument()
})

it('validates prices before sending and keeps the typed value', async () => {
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  const input = lipstick.getByLabelText('New price (TRY)')
  for (const value of ['0', '-3', '12.345', 'abc']) {
    fireEvent.change(input, { target: { value } })
    fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
    expect(lipstick.getByRole('alert')).toBeInTheDocument()
    expect(input).toHaveValue(value)
  }
  expect(priceRequests).toHaveLength(0)
})

it('blocks repeat submissions while a price is saving', async () => {
  let resolve
  priceReplies.push(() => new Promise((done) => { resolve = done }))
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  fireEvent.change(lipstick.getByLabelText('New price (TRY)'), { target: { value: '155' } })
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  const saving = await lipstick.findByRole('button', { name: 'Saving…' })
  expect(saving).toBeDisabled()
  expect(within(card('Rose Serum')).getByRole('button', { name: 'Publish with price' })).toBeDisabled()
  fireEvent.submit(saving.closest('form'))
  expect(priceRequests).toHaveLength(1)
  resolve(reply({ ...listed, price: '155' }))
  expect(await screen.findByText(/Velvet Lipstick price updated/)).toBeInTheDocument()
})

it('shows the other manager\u2019s price on conflict and keeps the typed value', async () => {
  priceReplies.push(() => reply({ error: 'Conflict', code: 'PRICE_CONFLICT', product: { ...listed, price: '160' } }, 409))
  priceReplies.push(() => reply({ ...listed, price: '170' }))
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  const input = lipstick.getByLabelText('New price (TRY)')
  fireEvent.change(input, { target: { value: '170' } })
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  expect(await lipstick.findByRole('alert')).toHaveTextContent(/Another manager changed this price to .*160,00/)
  expect(input).toHaveValue('170')
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  await screen.findByText(/Velvet Lipstick price updated/)
  expect(priceRequests[1].body).toEqual({ price: '170', previousPrice: '160.00' })
})

it('drops a product that was removed meanwhile', async () => {
  priceReplies.push(() => reply({ error: 'Removed', code: 'PRODUCT_REMOVED' }, 409))
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  fireEvent.change(lipstick.getByLabelText('New price (TRY)'), { target: { value: '170' } })
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  expect(await screen.findByText(/was removed from the store/)).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Velvet Lipstick' })).not.toBeInTheDocument()
})

it('keeps the typed value when saving fails and allows retry', async () => {
  priceReplies.push(() => Promise.reject(new TypeError('Failed to fetch')))
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  const input = lipstick.getByLabelText('New price (TRY)')
  fireEvent.change(input, { target: { value: '175.5' } })
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  expect(await lipstick.findByRole('alert')).toHaveTextContent('The pricing service is unavailable')
  expect(input).toHaveValue('175.5')
  expect(lipstick.getByRole('button', { name: 'Update price' })).toBeEnabled()
})

it('asks the user to sign in again when the session expires while saving', async () => {
  priceReplies.push(() => reply({ error: 'Authentication required.' }, 401))
  renderPage()
  await screen.findByRole('heading', { name: 'Velvet Lipstick' })
  const lipstick = within(card('Velvet Lipstick'))
  fireEvent.change(lipstick.getByLabelText('New price (TRY)'), { target: { value: '170' } })
  fireEvent.click(lipstick.getByRole('button', { name: 'Update price' }))
  expect(await screen.findByText(/Your session has expired/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
})

it('explains forbidden access and load failures with a retry', async () => {
  listReply = () => reply({ error: 'Access is not permitted.' }, 403)
  const view = renderPage()
  expect(await screen.findByText('Your account cannot manage prices.')).toBeInTheDocument()
  view.unmount()

  let calls = 0
  listReply = () => (++calls === 1 ? reply({ error: 'Products are unavailable.' }, 500) : reply([listed]))
  renderPage()
  expect(await screen.findByText('Products are unavailable.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Velvet Lipstick' })).toBeInTheDocument())
})

it('keeps the discount confirmation visible after the list refreshes', async () => {
  const fetchMock = globalThis.fetch
  let applied = false
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url === '/api/admin/catalog/discounts' && options.method === 'POST') {
      applied = true
      return reply({ id: 4, rate: '25.00', state: 'active', items: [{ productId: listed.id }] }, 201)
    }
    if (url === '/api/admin/catalog/discounts' && options.method === 'GET') {
      return reply(applied ? [{ id: 4, rate: '25.00', state: 'active', items: [{ productId: listed.id }] }] : [])
    }
    return fetchMock(url, options)
  }))
  render(<MemoryRouter><SalesPricingPage /></MemoryRouter>)
  const row = (await screen.findByRole('heading', { name: listed.name })).closest('li')
  fireEvent.click(within(row).getByLabelText('Include in discount selection'))
  fireEvent.change(screen.getByLabelText('Discount rate (%)'), { target: { value: '25' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 1 product(s)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  // The success notice survives the refresh that follows the campaign change.
  expect(await screen.findByText('Discount applied at 25.00% on 1 product(s).')).toBeInTheDocument()
  await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url]) => url === '/api/admin/catalog/pricing').length).toBeGreaterThan(1))
  expect(screen.getByText('Discount applied at 25.00% on 1 product(s).')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(screen.queryByText('Discount applied at 25.00% on 1 product(s).')).not.toBeInTheDocument())
})
