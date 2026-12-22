import { useEffect, useState } from 'react'
import { listDeliveries, updateDeliveryStatus } from '../api/delivery.js'
import {
  deliveryStatusLabel,
  nextDeliveryActionLabel,
  nextDeliveryStatus,
} from '../utils/deliveryStatus.js'
import './AdminDeliveriesPage.css'

function formatWhen(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString()
}

export default function AdminDeliveriesPage() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [updatingOrderId, setUpdatingOrderId] = useState(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setActionError('')

    listDeliveries(controller.signal)
      .then((deliveries) => {
        if (!controller.signal.aborted) {
          setResult({ attempt, deliveries })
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
  const deliveries = current?.deliveries
  const loadError = current?.error

  async function handleAdvance(orderId, status) {
    const nextStatus = nextDeliveryStatus(status)
    if (!nextStatus || updatingOrderId) return

    setUpdatingOrderId(orderId)
    setActionError('')

    try {
      await updateDeliveryStatus(orderId, nextStatus)
      setAttempt((value) => value + 1)
    } catch (error) {
      setActionError(error.message || 'Could not update delivery status.')
    } finally {
      setUpdatingOrderId(null)
    }
  }

  return (
    <section
      className="admin-deliveries"
      aria-labelledby="admin-deliveries-title"
      aria-busy={!current}
    >
      <p className="admin-deliveries__eyebrow">PRODUCT MANAGER</p>
      <h1 id="admin-deliveries-title">Deliveries</h1>
      <p className="admin-deliveries__intro">
        Advance active orders through processing, in transit, and delivered.
        Status only changes after the server confirms the update.
      </p>

      {!current && (
        <p className="admin-deliveries__notice" role="status">
          Loading deliveries…
        </p>
      )}

      {loadError && (
        <div className="admin-deliveries__error" role="alert">
          <p>{loadError.message}</p>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {actionError && (
        <div className="admin-deliveries__error" role="alert">
          {actionError}
          <button type="button" className="btn btn-outline-secondary ms-2"
            onClick={() => setAttempt((value) => value + 1)}>
            Refresh deliveries
          </button>
        </div>
      )}

      {deliveries && deliveries.length === 0 && (
        <p className="admin-deliveries__empty" role="status">
          No deliveries to manage yet.
        </p>
      )}

      {deliveries && deliveries.length > 0 && (
        <ul className="admin-deliveries__list">
          {deliveries.map((delivery) => {
            const actionLabel = nextDeliveryActionLabel(delivery.status)
            const busy = updatingOrderId === delivery.orderId

            return (
              <li
                key={delivery.orderId}
                className="admin-delivery-card"
                data-testid={`delivery-${delivery.orderId}`}
              >
                <div className="admin-delivery-card__header">
                  <h2>Order #{delivery.orderId}</h2>
                  <span
                    className="admin-delivery-card__status"
                    data-status={delivery.status}
                  >
                    {deliveryStatusLabel(delivery.status)}
                  </span>
                </div>

                <p className="admin-delivery-card__meta">
                  <strong>{delivery.customerName}</strong> · Customer #{delivery.customerId}
                  <br />
                  {delivery.deliveryAddress}
                  <br />
                  Purchased {formatWhen(delivery.purchasedAt)}
                </p>

                <ul className="admin-delivery-card__items">
                  {delivery.items.map((item) => (
                    <li key={`${delivery.orderId}-${item.productId}`}>
                      #{item.productId} · {item.name} × {item.quantity} · {item.lineTotal} {delivery.currency}
                    </li>
                  ))}
                </ul>

                <p>Total: {delivery.total} {delivery.currency} · <a href={`/api/admin/catalog/invoices/${delivery.orderId}`} target="_blank" rel="noreferrer">View invoice PDF</a></p>

                {actionLabel && (
                  <div className="admin-delivery-card__actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={Boolean(updatingOrderId)}
                      onClick={() =>
                        handleAdvance(delivery.orderId, delivery.status)
                      }
                    >
                      {busy ? 'Updating…' : actionLabel}
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
