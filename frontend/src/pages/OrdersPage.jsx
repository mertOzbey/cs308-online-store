import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listOrders } from '../api/orders.js'
import { deliveryStatusLabel } from '../utils/deliveryStatus.js'
import { formatPrice } from '../utils/productFormat.js'
import './OrdersPage.css'
import OrderReturns from '../components/OrderReturns.jsx'
import CancelOrderDialog from '../components/CancelOrderDialog.jsx'

function formatPurchaseDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'long',
    timeZone: 'Europe/Istanbul',
  }).format(date)
}

export default function OrdersPage({ canReturn = false, canCancel = false }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [cancelOrderId, setCancelOrderId] = useState(null)
  const [cancelledOrderId, setCancelledOrderId] = useState(null)

  useEffect(() => {
    const controller = new AbortController()

    listOrders(controller.signal)
      .then((orders) => {
        if (!controller.signal.aborted) {
          setResult({ attempt, orders })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResult({ attempt, error })
        }
      })

    return () => controller.abort()
  }, [attempt])

  const current = result?.attempt === attempt ? result : null
  const orders = current?.orders
  const error = current?.error

  function acceptCancellation(receipt) {
    setResult((previous) => ({
      ...previous,
      orders: previous.orders.map((order) => order.orderId === receipt.orderId
        ? { ...order, status: receipt.status }
        : order),
    }))
    setCancelledOrderId(receipt.orderId)
    setCancelOrderId(null)
  }

  return (
    <section
      className="orders-page"
      aria-labelledby="orders-title"
      aria-busy={!current}
    >
      <p className="orders-page__eyebrow">YOUR ACCOUNT</p>
      <h1 id="orders-title">Order history</h1>
      <p className="orders-page__intro">
        Review your purchases, live delivery status, and invoice links for this
        signed-in account.
      </p>

      {cancelledOrderId && <p role="status">Order #{cancelledOrderId} was cancelled.</p>}
      {canCancel && cancelOrderId !== null && (
        <CancelOrderDialog
          orderId={cancelOrderId}
          onClose={() => setCancelOrderId(null)}
          onCancelled={acceptCancellation}
          onRefresh={() => {
            setCancelOrderId(null)
            setAttempt((value) => value + 1)
          }}
        />
      )}

      {!current && (
        <p className="orders-page__notice" role="status">
          Loading orders…
        </p>
      )}

      {error && (
        <div className="orders-page__error" role="alert">
          <p>{error.message}</p>
          {error.status === 401 ? (
            <Link to="/login" state={{ returnTo: '/orders' }}>
              Sign in
            </Link>
          ) : (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {orders && orders.length === 0 && (
        <p className="orders-page__empty" role="status">
          You have no orders yet.
        </p>
      )}

      {orders && orders.length > 0 && (
        <ul className="orders-page__list">
          {orders.map((order) => (
            <li
              key={order.orderId}
              className="order-card"
              data-testid={`order-${order.orderId}`}
            >
              <div className="order-card__header">
                <h2>Order #{order.orderId}</h2>
                <span
                  className="order-card__status"
                  data-status={order.status}
                >
                  {deliveryStatusLabel(order.status)}
                </span>
              </div>

              <p className="order-card__meta">
                Purchased {formatPurchaseDate(order.purchasedAt)}
                {order.invoiceNumber ? (
                  <>
                    <br />
                    Invoice {order.invoiceNumber}
                  </>
                ) : null}
              </p>

              <ul className="order-card__items">
                {order.items.map((item) => (
                  <li key={`${order.orderId}-${item.productId}`}>
                    {item.name} × {item.quantity}
                  </li>
                ))}
              </ul>

              <div className="order-card__total">
                <span>Total</span>
                <span>{formatPrice(order.total)}</span>
              </div>

              {canReturn && order.status === 'delivered' && <OrderReturns orderId={order.orderId} />}
              <div className="order-card__actions">
                {canCancel && order.status === 'processing' && (
                  <button className="btn btn-outline-danger" type="button"
                    onClick={() => setCancelOrderId(order.orderId)}>
                    Cancel order
                  </button>
                )}
                <Link
                  className="btn btn-primary"
                  to={`/orders/${order.orderId}/invoice`}
                >
                  View invoice
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
