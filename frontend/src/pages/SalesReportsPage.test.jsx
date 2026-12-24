// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import SalesReportsPage from './SalesReportsPage.jsx'

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const money = keys => Object.fromEntries(['grossRevenue', 'voidedRevenue', 'refundedRevenue', 'netRevenue', 'soldCost',
  'reversedCost', 'netCost', 'profit'].map(key => [key, keys[key] ?? '0.00']))
const report = {
  from: '2026-12-05', to: '2026-12-08', timeZone: 'Europe/Istanbul', currency: 'TRY',
  cost: { rate: '0.50', basis: 'purchase-time unit price', rounding: 'half-up to 0.01 TRY per unit' },
  totals: { ...money({ grossRevenue: '250.00', voidedRevenue: '100.00', refundedRevenue: '75.00', netRevenue: '75.00',
    soldCost: '125.00', reversedCost: '87.50', netCost: '37.50', profit: '37.50' }), counts: { orders: 2, voids: 1, refunds: 1 } },
  days: [
    { date: '2026-12-05', ...money({ grossRevenue: '150.00', netRevenue: '150.00', soldCost: '75.00', netCost: '75.00', profit: '75.00' }), counts: { orders: 1, voids: 0, refunds: 0 } },
    { date: '2026-12-06', ...money({}), counts: { orders: 0, voids: 0, refunds: 0 } },
    { date: '2026-12-07', ...money({ voidedRevenue: '100.00', netRevenue: '-100.00', reversedCost: '50.00', netCost: '-50.00', profit: '-50.00' }), counts: { orders: 0, voids: 1, refunds: 0 } },
    { date: '2026-12-08', ...money({ refundedRevenue: '75.00', netRevenue: '-75.00', reversedCost: '37.50', netCost: '-37.50', profit: '-37.50' }), counts: { orders: 0, voids: 0, refunds: 1 } },
  ],
}
let handler
let calls

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:00:00Z') })
  calls = []
  handler = () => reply(report)
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    calls.push({ url, options })
    if (url.startsWith('/api/sales/reports?')) return handler(new URL(url, 'http://x').searchParams)
    throw new Error(`Unexpected request: ${url}`)
  }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('requests the default Istanbul period uncached and shows the API totals', async () => {
  render(<SalesReportsPage />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading report')
  expect(await screen.findByText(/2026-12-05 to 2026-12-08 in Istanbul time · 2 orders, 1 cancellation, 1 refund/)).toBeInTheDocument()
  expect(calls[0].url).toBe('/api/sales/reports?from=2026-11-25&to=2026-12-24')
  expect(calls[0].options).toMatchObject({ cache: 'no-store', credentials: 'same-origin' })
  const expected = { grossRevenue: '250,00', voidedRevenue: '100,00', refundedRevenue: '75,00', netRevenue: '75,00',
    netCost: '37,50', profit: '37,50' }
  for (const [key, text] of Object.entries(expected)) expect(screen.getByTestId(`total-${key}`)).toHaveTextContent(text)
  expect(screen.getByText(/Cost is assumed to be 50% of each item's purchase-time unit price/)).toBeInTheDocument()
})

it('draws one labelled bar per day and series, below zero for losses and flat for zero', async () => {
  render(<SalesReportsPage />)
  const chart = await screen.findByTestId('daily-chart')
  expect(chart).toHaveAttribute('role', 'img')
  expect(within(chart).getByText(/for 4 days; 2 days below zero/)).toBeInTheDocument()
  const bars = chart.querySelectorAll('rect')
  expect(bars).toHaveLength(8)
  const bar = (date, series) => chart.querySelector(`g[data-date="${date}"] rect[data-series="${series}"]`)
  expect(bar('2026-12-05', 'profit')).toHaveAttribute('data-state', 'positive')
  expect(bar('2026-12-06', 'netRevenue')).toHaveAttribute('data-state', 'zero')
  expect(bar('2026-12-07', 'netRevenue')).toHaveAttribute('data-state', 'negative')
  expect(bar('2026-12-08', 'profit')).toHaveAttribute('data-state', 'negative')
  // Each bar's accessible title carries the exact API value.
  expect(bar('2026-12-07', 'profit').querySelector('title')).toHaveTextContent('2026-12-07 Profit / loss: -50.00 TRY')
  // Negative bars start at the zero line and grow downwards.
  const zero = Number(chart.querySelector('line').getAttribute('y1'))
  expect(Number(bar('2026-12-07', 'netRevenue').getAttribute('y'))).toBeCloseTo(zero)
  expect(Number(bar('2026-12-05', 'netRevenue').getAttribute('y'))).toBeLessThan(zero)
  expect(within(chart).getByText('5 Dec')).toBeInTheDocument()

  const table = screen.getByRole('table', { name: 'Daily figures in TRY' })
  const rows = within(table).getAllByRole('row').slice(1)
  expect(rows).toHaveLength(4)
  expect(rows[2]).toHaveTextContent('2026-12-07')
  expect(within(rows[2]).getAllByRole('cell')[3]).toHaveTextContent('-₺100,00')
  expect(within(rows[2]).getAllByRole('cell')[3]).toHaveClass('text-danger')
})

it('validates the period, refetches, and shows the empty state', async () => {
  render(<SalesReportsPage />)
  await screen.findByTestId('daily-chart')
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-09' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show report' }))
  expect(screen.getByRole('alert')).toHaveTextContent('on or before')
  expect(calls).toHaveLength(1)

  handler = params => reply({ ...report, from: params.get('from'), to: params.get('to'),
    totals: { ...money({}), counts: { orders: 0, voids: 0, refunds: 0 } },
    days: [{ date: params.get('from'), ...money({}), counts: { orders: 0, voids: 0, refunds: 0 } }] })
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } })
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-10' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show report' }))
  expect(await screen.findByText('No sales, cancellations or refunds in this period.')).toBeInTheDocument()
  expect(calls[1].url).toBe('/api/sales/reports?from=2026-12-10&to=2026-12-10')
  expect(screen.getByTestId('total-profit')).toHaveTextContent('0,00')
})

it('shows retryable, inconsistent-ledger and permission errors', async () => {
  handler = () => reply({ code: 'REPORT_INCONSISTENT', error: 'Sales records are inconsistent.', problems: [] }, 503)
  render(<SalesReportsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Some sales records are inconsistent')
  handler = () => reply(report)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByTestId('daily-chart')).toBeInTheDocument()
  cleanup()

  handler = () => reply({ error: 'Access is not permitted.' }, 403)
  render(<SalesReportsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Only sales managers can view the report.')
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  await waitFor(() => expect(screen.queryByTestId('daily-chart')).not.toBeInTheDocument())
})
