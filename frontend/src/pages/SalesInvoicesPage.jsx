import { useEffect, useState } from 'react'
import { getSalesInvoice, listSalesInvoices, salesInvoicePdfUrl } from '../api/sales.js'
import { deliveryStatusLabel } from '../utils/deliveryStatus.js'
import { formatPrice } from '../utils/productFormat.js'
import { defaultSalesRange, formatStoreDateTime, validateSalesRange } from '../utils/salesDates.js'
import './SalesInvoicesPage.css'

const PAGE_SIZES = [25, 50, 100]

function AccessError({ error, onRetry }) {
  const message = error.status === 401 ? 'Your session has ended. Sign in again to view invoices.'
    : error.status === 403 ? 'Only sales managers can view invoices.' : error.message
  return <div role="alert" className="alert alert-danger d-flex flex-wrap gap-2 align-items-center">
    <span>{message}</span>
    {error.status !== 401 && error.status !== 403 && onRetry &&
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={onRetry}>Try again</button>}
  </div>
}

function InvoiceDetail({ invoiceNumber, onClose }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getSalesInvoice(invoiceNumber, controller.signal)
      .then(invoice => { if (!controller.signal.aborted) setResult({ invoiceNumber, attempt, invoice }) })
      .catch(error => { if (!controller.signal.aborted) setResult({ invoiceNumber, attempt, error }) })
    return () => controller.abort()
  }, [invoiceNumber, attempt])
  const current = result?.invoiceNumber === invoiceNumber && result?.attempt === attempt ? result : null
  const invoice = current?.invoice
  const pdf = salesInvoicePdfUrl(invoiceNumber)

  return <section className="sales-invoice-detail card p-3 mt-4" aria-labelledby="sales-invoice-title" aria-busy={!current}>
    <div className="d-flex flex-wrap gap-2 align-items-start">
      <h2 id="sales-invoice-title" className="h4 me-auto">Invoice {invoiceNumber}</h2>
      <button type="button" className="btn btn-sm btn-outline-secondary sales-no-print" onClick={onClose}>Close</button>
    </div>
    {!current && <p role="status">Loading invoice…</p>}
    {current?.error && <AccessError error={current.error} onRetry={() => setAttempt(n => n + 1)} />}
    {invoice && <>
      <div className="row g-3">
        <div className="col-md-6">
          <h3 className="h6">Billed to</h3>
          <p className="mb-0">{invoice.customer.name}</p>
          <p className="mb-0">{invoice.customer.email}</p>
          <p>{invoice.customer.deliveryAddress}</p>
        </div>
        <div className="col-md-6">
          <h3 className="h6">Purchase</h3>
          <p className="mb-0">Order #{invoice.orderId}</p>
          <p className="mb-0"><time dateTime={invoice.purchasedAt}>{formatStoreDateTime(invoice.purchasedAt)}</time> (Istanbul)</p>
          <p>Status: {deliveryStatusLabel(invoice.status)}</p>
        </div>
      </div>
      <table className="table table-sm">
        <caption>Items at the purchase-time price</caption>
        <thead><tr><th scope="col">Product</th><th scope="col">Unit price</th><th scope="col">Quantity</th><th scope="col">Line total</th></tr></thead>
        <tbody>{invoice.items.map(item => <tr key={item.productId}>
          <td>{item.name}</td><td>{formatPrice(item.unitPrice)}</td><td>{item.quantity}</td><td>{formatPrice(item.lineTotal)}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={3}>Total ({invoice.currency})</th><td><strong>{formatPrice(invoice.total)}</strong></td></tr></tfoot>
      </table>
      <div className="d-flex flex-wrap gap-2 sales-no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>Print invoice</button>
        <a className="btn btn-outline-primary" href={pdf} target="_blank" rel="noopener noreferrer">Open PDF</a>
        <a className="btn btn-outline-primary" href={pdf} download={`sulina-invoice-${invoiceNumber}.pdf`}>Download PDF</a>
      </div>
    </>}
  </section>
}

export default function SalesInvoicesPage() {
  const [draft, setDraft] = useState(() => ({ ...defaultSalesRange(), limit: 25 }))
  const [query, setQuery] = useState(() => ({ ...defaultSalesRange(), page: 1, limit: 25 }))
  const [formError, setFormError] = useState('')
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    listSalesInvoices(query, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ query, attempt, data }) })
      .catch(error => { if (!controller.signal.aborted) setResult({ query, attempt, error }) })
    return () => controller.abort()
  }, [query, attempt])

  const current = result?.query === query && result?.attempt === attempt ? result : null
  const data = current?.data

  function search(event) {
    event.preventDefault()
    const message = validateSalesRange(draft)
    setFormError(message)
    if (message) return
    setSelected(null)
    setQuery({ from: draft.from, to: draft.to, page: 1, limit: Number(draft.limit) })
  }

  const goTo = page => { setSelected(null); setQuery(previous => ({ ...previous, page })) }

  return <section className="container py-4 sales-invoices">
    <h1>Invoices</h1>
    <p className="text-body-secondary sales-no-print">All customers' invoices by purchase day in Istanbul time. Both dates are included.</p>
    <form className="row g-2 align-items-end mb-3 sales-no-print" onSubmit={search} noValidate aria-label="Invoice filters">
      <div className="col-sm-4 col-lg-3">
        <label className="form-label" htmlFor="invoice-from">From</label>
        <input id="invoice-from" className="form-control" type="date" required value={draft.from}
          onChange={e => setDraft(previous => ({ ...previous, from: e.target.value }))} />
      </div>
      <div className="col-sm-4 col-lg-3">
        <label className="form-label" htmlFor="invoice-to">To</label>
        <input id="invoice-to" className="form-control" type="date" required value={draft.to}
          onChange={e => setDraft(previous => ({ ...previous, to: e.target.value }))} />
      </div>
      <div className="col-sm-2">
        <label className="form-label" htmlFor="invoice-limit">Per page</label>
        <select id="invoice-limit" className="form-select" value={draft.limit}
          onChange={e => setDraft(previous => ({ ...previous, limit: e.target.value }))}>
          {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </div>
      <div className="col-auto"><button type="submit" className="btn btn-primary">Show invoices</button></div>
      {formError && <p role="alert" className="text-danger col-12 mb-0">{formError}</p>}
    </form>

    <div className="sales-no-print">
      {!current && <p role="status">Loading invoices…</p>}
      {current?.error && <AccessError error={current.error} onRetry={() => setAttempt(n => n + 1)} />}
      {data && data.total === 0 && <p role="status">No invoices between {data.from} and {data.to}.</p>}
      {data && data.total > 0 && <>
        <p role="status" className="mb-2">{data.total} invoice{data.total === 1 ? '' : 's'} from {data.from} to {data.to} · page {data.page} of {data.totalPages}</p>
        <div className="table-responsive">
          <table className="table table-hover align-middle">
            <caption className="visually-hidden">Invoices, newest first</caption>
            <thead><tr>
              <th scope="col">Invoice</th><th scope="col">Purchased (Istanbul)</th><th scope="col">Customer</th>
              <th scope="col">Items</th><th scope="col">Total</th><th scope="col">Status</th>
            </tr></thead>
            <tbody>{data.invoices.map(invoice => <tr key={invoice.invoiceNumber} aria-selected={selected === invoice.invoiceNumber}>
              <td><button type="button" className="btn btn-link p-0 text-start" onClick={() => setSelected(invoice.invoiceNumber)}
                aria-label={`View invoice ${invoice.invoiceNumber}`}>{invoice.invoiceNumber}</button></td>
              <td><time dateTime={invoice.purchasedAt}>{formatStoreDateTime(invoice.purchasedAt)}</time></td>
              <td>{invoice.customer.name}<br /><span className="small text-body-secondary">{invoice.customer.email}</span></td>
              <td>{invoice.itemCount}</td>
              <td>{formatPrice(invoice.total)}</td>
              <td>{deliveryStatusLabel(invoice.status)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <nav className="d-flex gap-2" aria-label="Invoice pages">
          <button type="button" className="btn btn-outline-secondary" disabled={data.page <= 1} onClick={() => goTo(data.page - 1)}>Previous page</button>
          <button type="button" className="btn btn-outline-secondary" disabled={data.page >= data.totalPages} onClick={() => goTo(data.page + 1)}>Next page</button>
        </nav>
      </>}
    </div>
    {selected && <InvoiceDetail key={selected} invoiceNumber={selected} onClose={() => setSelected(null)} />}
  </section>
}
