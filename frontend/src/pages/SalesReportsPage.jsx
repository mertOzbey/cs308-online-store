import { useEffect, useId, useState } from 'react'
import { getSalesReport } from '../api/sales.js'
import { formatPrice } from '../utils/productFormat.js'
import { defaultSalesRange, formatDayLabel, validateSalesRange } from '../utils/salesDates.js'
import './SalesReportsPage.css'

const TOTALS = [
  ['grossRevenue', 'Gross revenue'],
  ['voidedRevenue', 'Cancellations (voids)'],
  ['refundedRevenue', 'Refunds'],
  ['netRevenue', 'Net revenue'],
  ['netCost', 'Net cost'],
  ['profit', 'Profit / loss'],
]
const SERIES = [
  { key: 'netRevenue', label: 'Net revenue', className: 'is-revenue' },
  { key: 'profit', label: 'Profit / loss', className: 'is-profit' },
]
const isNegative = value => String(value).startsWith('-')
const isZero = value => /^-?0\.00$/.test(String(value))

function StateMessage({ error, onRetry }) {
  const message = error.status === 401 ? 'Your session has ended. Sign in again to view the report.'
    : error.status === 403 ? 'Only sales managers can view the report.'
      : error.code === 'REPORT_INCONSISTENT' ? 'Some sales records are inconsistent, so the report was not calculated. Please contact the development team.'
        : error.message
  return <div role="alert" className="alert alert-danger d-flex flex-wrap gap-2 align-items-center">
    <span>{message}</span>
    {error.status !== 401 && error.status !== 403 &&
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={onRetry}>Try again</button>}
  </div>
}

// Bars are only geometry; every figure shown as text comes from the exact API strings.
function DailyChart({ days }) {
  const titleId = useId()
  const width = 720
  const height = 260
  const padding = { top: 16, right: 12, bottom: 40, left: 12 }
  const values = days.flatMap(day => SERIES.map(series => Number(day[series.key])))
  const top = Math.max(0, ...values)
  const bottom = Math.min(0, ...values)
  const span = top - bottom || 1
  const plotHeight = height - padding.top - padding.bottom
  const y = value => padding.top + ((top - value) / span) * plotHeight
  const band = (width - padding.left - padding.right) / days.length
  const barWidth = Math.max(1, band * 0.36)
  const labelEvery = Math.ceil(days.length / 12)
  const zeroY = y(0)
  const negativeDays = days.filter(day => isNegative(day.profit) || isNegative(day.netRevenue)).length

  return <figure className="sales-chart mb-4">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={titleId} data-testid="daily-chart">
      <title id={titleId}>{`Daily net revenue and profit or loss for ${days.length} day${days.length === 1 ? '' : 's'}; ${negativeDays} day${negativeDays === 1 ? '' : 's'} below zero. Exact values are in the table below.`}</title>
      <line className="sales-chart-axis" x1={padding.left} x2={width - padding.right} y1={zeroY} y2={zeroY} />
      {days.map((day, index) => {
        const x = padding.left + index * band + band * 0.12
        return <g key={day.date} data-date={day.date}>
          {SERIES.map((series, seriesIndex) => {
            const raw = day[series.key]
            const value = Number(raw)
            const barTop = isZero(raw) ? zeroY - 1 : Math.min(y(value), zeroY)
            const barHeight = isZero(raw) ? 2 : Math.max(1, Math.abs(y(value) - zeroY))
            const state = isZero(raw) ? 'zero' : isNegative(raw) ? 'negative' : 'positive'
            return <rect key={series.key} x={x + seriesIndex * barWidth} y={barTop} width={barWidth} height={barHeight}
              className={`sales-chart-bar ${series.className} is-${state}`} data-series={series.key} data-state={state}>
              <title>{`${day.date} ${series.label}: ${raw} TRY`}</title>
            </rect>
          })}
          {index % labelEvery === 0 && <text className="sales-chart-label" x={x + barWidth} y={height - 18} textAnchor="middle">
            {formatDayLabel(day.date)}</text>}
        </g>
      })}
    </svg>
    <figcaption className="d-flex flex-wrap gap-3 small">
      {SERIES.map(series => <span key={series.key}><span className={`sales-chart-key ${series.className}`} aria-hidden="true" /> {series.label}</span>)}
      <span>Bars below the line are negative; a flat mark means zero.</span>
    </figcaption>
  </figure>
}

export default function SalesReportsPage() {
  const [draft, setDraft] = useState(() => defaultSalesRange())
  const [query, setQuery] = useState(() => defaultSalesRange())
  const [formError, setFormError] = useState('')
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getSalesReport(query, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ query, attempt, data }) })
      .catch(error => { if (!controller.signal.aborted) setResult({ query, attempt, error }) })
    return () => controller.abort()
  }, [query, attempt])

  const current = result?.query === query && result?.attempt === attempt ? result : null
  const report = current?.data
  const counts = report?.totals.counts
  const empty = counts && counts.orders + counts.voids + counts.refunds === 0

  function submit(event) {
    event.preventDefault()
    const message = validateSalesRange(draft)
    setFormError(message)
    if (!message) setQuery({ from: draft.from, to: draft.to })
  }

  return <section className="container py-4">
    <h1>Revenue and profit</h1>
    <form className="row g-2 align-items-end mb-3" onSubmit={submit} noValidate aria-label="Report filters">
      <div className="col-sm-4 col-lg-3">
        <label className="form-label" htmlFor="report-from">From</label>
        <input id="report-from" className="form-control" type="date" required value={draft.from}
          onChange={e => setDraft(previous => ({ ...previous, from: e.target.value }))} />
      </div>
      <div className="col-sm-4 col-lg-3">
        <label className="form-label" htmlFor="report-to">To</label>
        <input id="report-to" className="form-control" type="date" required value={draft.to}
          onChange={e => setDraft(previous => ({ ...previous, to: e.target.value }))} />
      </div>
      <div className="col-auto"><button type="submit" className="btn btn-primary">Show report</button></div>
      {formError && <p role="alert" className="text-danger col-12 mb-0">{formError}</p>}
    </form>

    {!current && <p role="status">Loading report…</p>}
    {current?.error && <StateMessage error={current.error} onRetry={() => setAttempt(n => n + 1)} />}
    {report && <>
      <p role="status" className="text-body-secondary">
        {report.from} to {report.to} in Istanbul time · {counts.orders} order{counts.orders === 1 ? '' : 's'}, {counts.voids} cancellation{counts.voids === 1 ? '' : 's'}, {counts.refunds} refund{counts.refunds === 1 ? '' : 's'}
      </p>
      {empty && <p>No sales, cancellations or refunds in this period.</p>}
      <dl className="row g-3 sales-report-totals" aria-label="Period totals">
        {TOTALS.map(([key, label]) => <div key={key}
          className={`col-6 col-lg-2 sales-report-total${isNegative(report.totals[key]) ? ' is-negative' : ''}`}>
          <dt className="small text-body-secondary">{label}</dt>
          <dd className="h5 mb-0" data-testid={`total-${key}`}>{formatPrice(report.totals[key])}</dd>
        </div>)}
      </dl>
      <p className="small text-body-secondary">
        Net cost = sold cost {formatPrice(report.totals.soldCost)} − reversed cost {formatPrice(report.totals.reversedCost)}.
        Cost is assumed to be 50% of each item's purchase-time unit price (rounded per unit), as the project allows.
        Cancellations and refunds count on the day they were confirmed.
      </p>
      <h2 className="h5">Daily figures</h2>
      <DailyChart days={report.days} />
      <div className="table-responsive">
        <table className="table table-sm">
          <caption>Daily figures in TRY</caption>
          <thead><tr><th scope="col">Day</th><th scope="col">Gross revenue</th><th scope="col">Cancellations</th><th scope="col">Refunds</th>
            <th scope="col">Net revenue</th><th scope="col">Net cost</th><th scope="col">Profit / loss</th></tr></thead>
          <tbody>{report.days.map(day => <tr key={day.date}>
            <th scope="row">{day.date}</th>
            {['grossRevenue', 'voidedRevenue', 'refundedRevenue', 'netRevenue', 'netCost', 'profit'].map(key =>
              <td key={key} className={isNegative(day[key]) ? 'text-danger' : undefined}>{formatPrice(day[key])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>
}
