import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getOrderInvoice, getInvoicePdfUrl } from '../api/invoice.js'
import { formatPrice } from '../utils/productFormat.js'
import './InvoicePage.css'

export default function InvoicePage() {
  const { orderId } = useParams()
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    getOrderInvoice(orderId, controller.signal)
      .then((invoice) => {
        if (!controller.signal.aborted) {
          setResult({ orderId, attempt, invoice })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResult({ orderId, attempt, error })
        }
      })

    return () => controller.abort()
  }, [orderId, attempt])

  const current = result?.orderId === orderId &&
    result?.attempt === attempt ? result : null

  const invoice = current?.invoice
  const error = current?.error

  return (
    <section
      className="invoice-page"
      aria-labelledby="invoice-title"
      aria-busy={!current}
    >
      <Link className="invoice-back" to="/orders">
        ← Back to orders
      </Link>

      <p className="invoice-eyebrow">SULINA EXCLUSIVE</p>
      <h1 id="invoice-title">Invoice</h1>

      {!current && (
        <p className="invoice-notice" role="status">
          Loading invoice...
        </p>
      )}

      {error && (
        <div className="invoice-error" role="alert">
          <h2>Invoice unavailable</h2>
          <p>{error.message}</p>

          {error.status === 401 ? (
            <Link
              to="/login"
              state={{ returnTo: `/orders/${orderId}/invoice` }}
            >
              Sign in
            </Link>
          ) : (
            <button
              className="invoice-button"
              type="button"
              onClick={() => setAttempt(value => value + 1)}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {invoice && (
        <article className="invoice-document">
          <header className="invoice-header">
            <div>
              <p className="invoice-eyebrow">
                YOUR PURCHASE
              </p>
              <h2>{invoice.invoiceNumber}</h2>
              <p>Order #{invoice.orderId}</p>
            </div>

            <span className="invoice-paid">Paid</span>
          </header>

          <div className="invoice-information">
            <div>
              <h3>Billed to</h3>
              <p>{invoice.customer.name}</p>
              <p>{invoice.customer.email}</p>
              <p>{invoice.customer.deliveryAddress}</p>
            </div>

            <div>
              <h3>Purchase date</h3>
              <time dateTime={invoice.purchasedAt}>
                {new Intl.DateTimeFormat('en-GB', {
                  dateStyle: 'long',
                  timeZone: 'Europe/Istanbul',
                }).format(new Date(invoice.purchasedAt))}
              </time>
              <h3 className="invoice-currency">Currency</h3>
              <p>{invoice.currency}</p>
            </div>
          </div>

          <h3>Purchased items</h3>

          <ul className="invoice-items">
            {invoice.items.map(item => (
              <li key={item.productId}>
                <h4>{item.name}</h4>

                <dl>
                  <div>
                    <dt>Quantity</dt>
                    <dd>{item.quantity}</dd>
                  </div>
                  <div>
                    <dt>Unit price</dt>
                    <dd>{formatPrice(item.unitPrice)}</dd>
                  </div>
                  <div>
                    <dt>Amount</dt>
                    <dd>{formatPrice(item.lineTotal)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <div className="invoice-total">
            <strong>Total paid</strong>
            <strong>{formatPrice(invoice.total)}</strong>
          </div>

          <footer className="invoice-footer">
            <p>Thank you for shopping with Sulina Exclusive.</p>

            <a
              className="invoice-button"
              href={getInvoicePdfUrl(invoice.invoiceNumber)}
              target="_blank"
              rel="noopener noreferrer"
            >
              View PDF invoice
            </a>
          </footer>
        </article>
      )}
    </section>
  )
}
