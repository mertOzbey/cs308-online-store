// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import OrderReturns from './OrderReturns.jsx'
import SalesReturnsPage from '../pages/SalesReturnsPage.jsx'
import * as api from '../api/returns.js'

vi.mock('../api/returns.js', () => ({
  getReturns: vi.fn(), submitReturn: vi.fn(), listSalesReturns: vi.fn(),
  decideReturn: vi.fn(), receiveReturn: vi.fn(), refundReturn: vi.fn(),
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
it('requires physical confirmation before showing the refund button', async () => {
  const row = { id: 1, orderId: 5, itemName: 'Cream', qty: 1, purchasedQty: 2, paidAmount: '10.00', status: 'approved' }
  api.listSalesReturns.mockResolvedValue([row])
  api.receiveReturn.mockResolvedValue({})
  render(<SalesReturnsPage />)
  const button = await screen.findByRole('button', { name: 'Confirm receipt' })
  expect(screen.queryByRole('button', { name: 'Refund' })).not.toBeInTheDocument()
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Physical item received'))
  api.listSalesReturns.mockResolvedValue([{ ...row, status: 'received' }])
  fireEvent.click(button)
  await screen.findByText('Physical receipt recorded; refund not yet executed.')
  expect(api.receiveReturn).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Refund' })).toBeInTheDocument()
  expect(api.refundReturn).not.toHaveBeenCalled()
})

const received = { id: 7, orderId: 5, itemName: 'Cream', qty: 1, purchasedQty: 2, paidAmount: '75.00', status: 'received' }
const refunded = { ...received, status: 'refunded', refund: { amount: '75.00', currency: 'TRY', reference: 'mock-refund-demo' } }

it('confirms the original amount, disables duplicate actions, then displays the receipt', async () => {
  api.listSalesReturns.mockResolvedValue([received])
  let finish
  api.refundReturn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<SalesReturnsPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Refund', exact: true }))
  expect(screen.getByText(/Confirm the simulated refund/)).toHaveTextContent('75,00')
  expect(api.refundReturn).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Refund', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }))
  expect(screen.getByRole('button', { name: 'Refunding…' })).toBeDisabled()
  expect(api.refundReturn).toHaveBeenCalledWith(received.id, expect.any(AbortSignal))
  api.listSalesReturns.mockResolvedValue([refunded])
  await act(async () => finish(refunded))
  await screen.findByText('refunded', { selector: 'strong' })
  expect(screen.getByRole('status')).toHaveTextContent('mock-refund-demo')
  expect(screen.queryByRole('button', { name: 'Refund', exact: true })).not.toBeInTheDocument()
})

it('offers retry of the same return after a failed response', async () => {
  api.listSalesReturns.mockResolvedValue([received])
  api.refundReturn.mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce(refunded)
  render(<SalesReturnsPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Refund', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost')
  api.listSalesReturns.mockResolvedValue([refunded])
  fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }))
  await screen.findByText('refunded', { selector: 'strong' })
  expect(api.refundReturn.mock.calls.map(call => call[0])).toEqual([7, 7])
})

it('refreshes a stale received row after a conflict instead of creating another refund', async () => {
  api.listSalesReturns.mockResolvedValue([received])
  api.refundReturn.mockRejectedValueOnce(Object.assign(new Error('Return status changed.'), { status: 409 }))
  render(<SalesReturnsPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Refund', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Return status changed.')
  api.listSalesReturns.mockResolvedValue([refunded])
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByText('refunded', { selector: 'strong' })
  expect(screen.queryByRole('button', { name: 'Refund', exact: true })).not.toBeInTheDocument()
  expect(api.refundReturn).toHaveBeenCalledTimes(1)
})

it('shows no refund action for pending, approved, rejected or refunded rows', async () => {
  api.listSalesReturns.mockResolvedValue(['pending', 'approved', 'rejected', 'refunded'].map((status, i) => ({ ...refunded, id: i + 1, status })))
  render(<SalesReturnsPage />)
  await screen.findByText('refunded', { selector: 'strong' })
  expect(screen.queryByRole('button', { name: 'Refund', exact: true })).not.toBeInTheDocument()
})

it('aborts a pending refund when the sales account workspace unmounts', async () => {
  api.listSalesReturns.mockResolvedValue([received])
  let finish
  api.refundReturn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const { unmount } = render(<SalesReturnsPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Refund', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }))
  const signal = api.refundReturn.mock.calls[0][1]
  unmount()
  expect(signal.aborted).toBe(true)
  api.listSalesReturns.mockResolvedValue([])
  render(<SalesReturnsPage />)
  await act(async () => finish(refunded))
  await waitFor(() => expect(screen.getByText('No return requests.')).toBeInTheDocument())
  expect(screen.queryByText(/mock-refund-demo/)).not.toBeInTheDocument()
})

it('customer history shows persisted amount and reference without any refund action', async () => {
  api.getReturns.mockResolvedValue({ ...data, eligible: false, requests: [refunded] })
  render(<OrderReturns orderId={5} />)
  expect(await screen.findByText(/mock-refund-demo/)).toHaveTextContent('75,00')
  expect(screen.queryByRole('button', { name: 'Refund', exact: true })).not.toBeInTheDocument()
})
