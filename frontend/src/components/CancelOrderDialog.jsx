import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { cancelOrder } from '../api/orders.js'

export default function CancelOrderDialog({ orderId, onClose, onCancelled, onRefresh }) {
  const dialog = useRef(null)
  const request = useRef(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => {
      request.current?.abort()
      element.close()
    }
  }, [])

  async function confirm() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError(null)
    try {
      const receipt = await cancelOrder(orderId, controller.signal)
      if (!controller.signal.aborted) onCancelled(receipt)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="order-cancel-dialog" aria-labelledby="cancel-order-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!request.current) onClose()
      }}>
      <h2 id="cancel-order-title">Cancel order #{orderId}?</h2>
      <p>Your order will stop processing. You can still view the original invoice.</p>
      {error && <p role="alert">{error.message}</p>}
      {pending && <p role="status">Cancelling order…</p>}
      <div className="order-card__actions">
        <button className="btn btn-outline-secondary" type="button" onClick={onClose} disabled={pending}>
          Keep order
        </button>
        {error?.status === 401 ? (
          <Link to="/login" state={{ returnTo: '/orders' }}>Sign in</Link>
        ) : (
          <button className="btn btn-danger" type="button" onClick={confirm} disabled={pending}>
            {error ? 'Try cancellation again' : 'Confirm cancellation'}
          </button>
        )}
        {error && error.status !== 401 && (
          <button className="btn btn-outline-secondary" type="button" onClick={onRefresh}>Refresh orders</button>
        )}
      </div>
    </dialog>
  )
}
