// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from '../App.jsx'
import CheckoutPage from './CheckoutPage.jsx'
import { loadAccountCart, saveAccountCart } from '../utils/cartStorage.js'
import { TEST_CARDS } from '../utils/testCard.js'

const api = vi.hoisted(() => ({ getAccount: vi.fn(), signOut: vi.fn(), signIn: vi.fn(), submitCheckout: vi.fn() }))
vi.mock('../api/auth.js', () => api)
vi.mock('../api/checkout.js', () => ({ submitCheckout: api.submitCheckout }))
vi.mock('../components/support/SupportWidget.jsx', () => ({ default: () => null }))

const first = { id: 41, name: 'First Buyer', role: 'CUSTOMER' }
const second = { id: 42, name: 'Second Buyer', role: 'CUSTOMER' }
const line = (id, name) => ({ product: { id, name, price: '12.50' }, quantity: 1 })

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.getAccount.mockResolvedValue(first)
  api.signOut.mockResolvedValue(null)
  api.signIn.mockResolvedValue(second)
  saveAccountCart(first.id, [line(1, 'First cart item')])
  saveAccountCart(second.id, [line(2, 'Second cart item')])
})
afterEach(() => { cleanup(); localStorage.clear() })

it('ignores a previous account payment receipt after sign-out and another customer signs in', async () => {
  let finish
  api.submitCheckout.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  render(<MemoryRouter initialEntries={['/checkout']}><App /></MemoryRouter>)
  await screen.findByRole('heading', { name: 'Checkout', exact: true })
  fireEvent.change(screen.getByLabelText('Test card number'), { target: { value: TEST_CARDS.approved } })
  fireEvent.click(screen.getByRole('button', { name: 'Pay now', exact: true }))
  expect(api.submitCheckout).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Sign out', exact: true }))
  await screen.findByRole('heading', { name: 'Welcome back' })
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'second@example.test' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Synthetic-password-only' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }))
  await screen.findByRole('heading', { name: 'Checkout', exact: true })
  expect(screen.getByText('Second cart item')).toBeInTheDocument()
  await act(async () => finish({ status: 201, body: { payment: { status: 'approved' }, order: { orderId: 99 } } }))
  await waitFor(() => expect(loadAccountCart(second.id)).toEqual([line(2, 'Second cart item')]))
  expect(screen.getByRole('heading', { name: 'Checkout', exact: true })).toBeInTheDocument()
  expect(screen.getByText('Second cart item')).toBeInTheDocument()
})

it('renders the valid cached cart lines when another saved price is corrupted', () => {
  localStorage.setItem('sulina.accountCart.41', JSON.stringify([
    { product: { id: 1, name: 'Broken cached item', price: {} }, quantity: 1 },
    line(2, 'Recoverable cart item'),
  ]))
  expect(() => render(<MemoryRouter><CheckoutPage cart={{ items: loadAccountCart(first.id), busy: false }}
    submitCheckout={api.submitCheckout} onSuccess={vi.fn()} /></MemoryRouter>)).not.toThrow()
  expect(screen.getByText('Recoverable cart item')).toBeInTheDocument()
  expect(screen.queryByText('Broken cached item')).not.toBeInTheDocument()
})
