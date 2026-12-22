// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import OrderReturns from './OrderReturns.jsx'
import SalesReturnsPage from '../pages/SalesReturnsPage.jsx'
import * as api from '../api/returns.js'

vi.mock('../api/returns.js', () => ({
  getReturns: vi.fn(), submitReturn: vi.fn(), listSalesReturns: vi.fn(),
  decideReturn: vi.fn(), receiveReturn: vi.fn(),
}))
afterEach(() => { cleanup(); vi.clearAllMocks() })
const data = { eligible: true, deadline: '2027-01-01T00:00:00Z', items: [{ productId: 1, name: 'Cream', purchasedQty: 2, remainingQty: 2 }, { productId: 2, name: 'Soap', purchasedQty: 3, remainingQty: 3 }], requests: [] }
it('selects a purchased item and retries using the same key after a network failure', async () => {
  api.getReturns.mockResolvedValue(data)
  api.submitReturn.mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce({})
  render(<OrderReturns orderId={123} />)
  fireEvent.change(await screen.findByLabelText('Return item'), { target: { value: '2' } })
  fireEvent.change(screen.getByLabelText('Return quantity'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Request return' }))
  await screen.findByRole('alert')
  const payload = api.submitReturn.mock.calls[0][1]
  expect(payload).toMatchObject({ productId: 2, qty: 2 })
  api.getReturns.mockResolvedValue({ ...data, requests: [{ id: 1, itemName: 'Soap', qty: 2, status: 'pending', paidAmount: '15.00' }] })
  fireEvent.click(screen.getByRole('button', { name: 'Request return' }))
  await screen.findByText('pending')
  expect(api.submitReturn.mock.calls[1][1]).toEqual(payload)
})
it('shows terminal refunded status without displaying return controls for expired orders', async () => {
  api.getReturns.mockResolvedValue({ ...data, eligible: false, requests: [{ id: 1, itemName: 'Cream', qty: 1, status: 'refunded', paidAmount: '10.00' }] })
  render(<OrderReturns orderId={123} />)
  expect(await screen.findByText('refunded')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Request return' })).not.toBeInTheDocument()
})
it('requires physical confirmation and shows no refund button', async () => {
  const row = { id: 1, orderId: 5, itemName: 'Cream', qty: 1, purchasedQty: 2, paidAmount: '10.00', status: 'approved' }
  api.listSalesReturns.mockResolvedValue([row])
  api.receiveReturn.mockResolvedValue({})
  render(<SalesReturnsPage />)
  const button = await screen.findByRole('button', { name: 'Confirm receipt' })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Physical item received'))
  api.listSalesReturns.mockResolvedValue([{ ...row, status: 'received' }])
  fireEvent.click(button)
  await screen.findByText('Physical receipt recorded; refund not yet executed.')
  expect(api.receiveReturn).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: /refund/i })).not.toBeInTheDocument()
})
