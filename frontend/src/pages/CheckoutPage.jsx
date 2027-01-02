import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../utils/productFormat.js'
import { resolveTestCard, TEST_CARDS } from '../utils/testCard.js'
import './CheckoutPage.css'

function calculateTotal(items) {
  const total = items.reduce((sum, { product, quantity }) => {
    const [whole, fraction = ''] = String(product.price).split('.')
    const cents = BigInt(whole) * 100n
      + BigInt(fraction.padEnd(2, '0'))

    return sum + cents * BigInt(quantity)
  }, 0n)

  return `${total / 100n}.${String(total % 100n).padStart(2, '0')}`
}

export default function CheckoutPage({
  cart,
  submitCheckout,
  onSuccess,
}) {
  const cardInput = useRef(null)
  const [cardError, setCardError] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [stockConflicts, setStockConflicts] = useState([])
  const [orderId, setOrderId] = useState(null)

  const submitting = useRef(false)
  const completed = useRef(false)
  const attempt = useRef(null)
  const lifecycle = useRef(null)

  useEffect(() => {
    const scope = { active: true }
    lifecycle.current = scope
    return () => { scope.active = false }
  }, [])

  const items = cart.items
  const total = calculateTotal(items)

  async function handleSubmit(event) {
    event.preventDefault()

    if (submitting.current || completed.current ||
        items.length === 0 || cart.busy) return

    setError('')
    setStockConflicts([])

    const { paymentToken, error: validationError } = resolveTestCard(cardInput.current.value)
    if (validationError) {
      setCardError(validationError)
      cardInput.current.focus()
      return
    }

    submitting.current = true
    setPending(true)
    const scope = lifecycle.current

    let confirmedOrderId = null

    try {
      const requestItems = items.map(({ product, quantity }) => ({
        productId: product.id,
        quantity,
      }))

      const signature = JSON.stringify({
        items: requestItems,
        paymentToken,
      })

      if (attempt.current?.signature !== signature) {
        attempt.current = {
          signature,
          key: globalThis.crypto.randomUUID(),
        }
      }

      const response = await submitCheckout({
        items: requestItems,
        paymentToken,
        idempotencyKey: attempt.current.key,
      })

      // The server may commit after this screen is left. Its late receipt must
      // not navigate or clear the cart belonging to a newer page/account.
      if (!scope.active) return

      const { status, body } = response

      if (
        status === 201 &&
        body.payment?.status === 'approved' &&
        Number.isInteger(body.order?.orderId)
      ) {
        confirmedOrderId = body.order.orderId
        completed.current = true
        setOrderId(confirmedOrderId)
        attempt.current = null
      } else {
        if (status >= 400 && status < 500) {
          attempt.current = null
        }

        if (status === 409 && body.code === 'STOCK_CONFLICT') {
          setStockConflicts(body.items ?? [])
        }

        setError(
          body.error || 'Payment could not be completed.'
        )
      }
    } catch {
      if (scope.active) setError('Unable to complete payment. Please try again.')
    } finally {
      submitting.current = false
      if (scope.active) setPending(false)
    }

    if (scope.active && confirmedOrderId !== null) {
      onSuccess(confirmedOrderId)
    }
  }

  return (
    <section
      className="checkout-page"
      aria-labelledby="checkout-title"
      aria-busy={pending}
    >
      <Link className="checkout-back" to="/cart">
        ← Back to cart
      </Link>

      <p className="checkout-eyebrow">SULINA EXCLUSIVE</p>
      <h1 id="checkout-title">Checkout</h1>

      {orderId !== null ? (
        <div className="checkout-success" role="status">
          <h2>Payment successful!</h2>
          <p>Order number: {orderId}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="checkout-empty">
          <p>Your cart is empty.</p>
          <Link to="/products">Browse products</Link>
        </div>
      ) : (
        <div className="checkout-layout">
          <div className="checkout-summary">
            <h2>Order summary</h2>

            <ul className="checkout-items">
              {items.map(({ product, quantity }) => (
                <li key={product.id}>
                  <div>
                    <h3>{product.name}</h3>
                    <p>Quantity: {quantity}</p>
                  </div>
                  <span>
                    {formatPrice(product.price)} each
                  </span>
                </li>
              ))}
            </ul>

            <div className="checkout-total">
              <strong>Total</strong>
              <strong>{formatPrice(total)}</strong>
            </div>
          </div>

          <form
            className="checkout-form"
            onSubmit={handleSubmit}
            noValidate
          >
            <h2>Payment details</h2>

            <label htmlFor="test-card">Test card number</label>
            <p className="checkout-hint" id="test-card-hint">
              Use a demo number below. Please keep real card details private.
              <br />Approval: <strong>{TEST_CARDS.approved}</strong>
              <br />Decline: <strong>{TEST_CARDS.declined}</strong>
            </p>
            <input
              ref={cardInput}
              id="test-card"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              required
              aria-invalid={Boolean(cardError)}
              aria-describedby={cardError ? 'test-card-hint test-card-error' : 'test-card-hint'}
              onChange={() => {
                setCardError('')
                setError('')
                setStockConflicts([])
              }}
            />
            {cardError && (
              <p id="test-card-error" className="checkout-error" role="alert">{cardError}</p>
            )}

            {error && (
              <div className="checkout-error" role="alert">
                <p>{error}</p>

                {stockConflicts.length > 0 && (
                  <ul>
                    {stockConflicts.map((item) => (
                      <li key={item.productId}>
                        {items.find(
                          ({ product }) =>
                            product.id === item.productId
                        )?.product.name ?? item.productId}
                        {' — Available: '}
                        {item.availableQuantity}
                        {' / Requested: '}
                        {item.requestedQuantity}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <button
              className="checkout-submit"
              type="submit"
              disabled={pending || cart.busy}
            >
              {pending ? 'Processing payment...' : 'Pay now'}
            </button>

            {pending && (
              <p role="status">Submitting payment...</p>
            )}
          </form>
        </div>
      )}
    </section>
  )
}
