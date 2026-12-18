import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listPricingProducts, toFixedPrice, updateProductPrice, validatePriceInput } from '../api/pricing.js'
import { formatPrice } from '../utils/productFormat.js'
import './SalesPricingPage.css'

const FILTERS = [
  { value: 'all', label: 'All products' },
  { value: 'awaiting_price', label: 'Awaiting price' },
  { value: 'listed', label: 'Listed' },
]

function AccessMessage({ status }) {
  if (status === 401) {
    return (
      <div className="sales-pricing__error" role="alert">
        <p className="mb-2">Your session has expired. Sign in again to manage prices.</p>
        <Link className="btn btn-primary btn-sm" to="/login" state={{ returnTo: '/sales' }}>Sign in</Link>
      </div>
    )
  }
  return (
    <div className="sales-pricing__error" role="alert">
      <p className="mb-0">Your account cannot manage prices.</p>
    </div>
  )
}

export default function SalesPricingPage() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [products, setProducts] = useState([])
  const [drafts, setDrafts] = useState({})
  const [rowErrors, setRowErrors] = useState({})
  const [savingId, setSavingId] = useState(null)
  const [notice, setNotice] = useState('')
  const [accessStatus, setAccessStatus] = useState(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    listPricingProducts(controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return
        setProducts(rows)
        setResult({ attempt })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401 || error.status === 403) setAccessStatus(error.status)
        setResult({ attempt, error })
      })
    return () => controller.abort()
  }, [attempt])

  const loading = result?.attempt !== attempt
  const loadError = !loading ? result?.error : null
  const awaitingCount = products.filter((product) => product.listingState === 'awaiting_price').length
  const search = query.trim().toLowerCase()
  const visible = products.filter((product) =>
    (filter === 'all' || product.listingState === filter) &&
    (!search || `${product.name} ${product.serialNumber} ${product.model}`.toLowerCase().includes(search)))

  function reload() {
    setNotice('')
    setRowErrors({})
    setAttempt((value) => value + 1)
  }

  function replaceProduct(updated) {
    setProducts((rows) => rows.map((row) => (row.id === updated.id ? updated : row)))
  }

  function dropProduct(id) {
    setProducts((rows) => rows.filter((row) => row.id !== id))
    setDrafts(({ [id]: _removed, ...rest }) => rest)
  }

  async function handleSave(event, product) {
    event.preventDefault()
    if (savingId !== null) return
    const draft = drafts[product.id] ?? ''
    const checked = validatePriceInput(draft)
    if (checked.error) {
      setRowErrors((errors) => ({ ...errors, [product.id]: checked.error }))
      return
    }

    setSavingId(product.id)
    setNotice('')
    setRowErrors(({ [product.id]: _cleared, ...rest }) => rest)
    try {
      const updated = await updateProductPrice(product.id, checked.price, toFixedPrice(product.price))
      replaceProduct(updated)
      setDrafts(({ [product.id]: _saved, ...rest }) => rest)
      setNotice(product.listingState === 'awaiting_price'
        ? `${product.name} is now listed at ${formatPrice(updated.price)}.`
        : `${product.name} price updated to ${formatPrice(updated.price)}.`)
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        setAccessStatus(error.status)
      } else if (error.code === 'PRICE_CONFLICT' && error.product) {
        replaceProduct(error.product)
        setRowErrors((errors) => ({ ...errors, [product.id]:
          `Another manager changed this price to ${formatPrice(error.product.price)}. Review it and save again.` }))
      } else if (error.code === 'PRODUCT_REMOVED' || error.status === 404) {
        dropProduct(product.id)
        setNotice(`${product.name} was removed from the store and can no longer be priced.`)
      } else {
        setRowErrors((errors) => ({ ...errors, [product.id]: error.message }))
      }
    } finally {
      setSavingId(null)
    }
  }

  return (
    <section className="sales-pricing" aria-labelledby="sales-pricing-title">
      <p className="sales-pricing__eyebrow">SALES MANAGER</p>
      <h1 id="sales-pricing-title">Pricing</h1>
      <p className="sales-pricing__intro">
        Set the first price to publish new products, or update the price of listed products.
        Prices are in Turkish lira. Past orders and invoices keep the price that was paid.
      </p>

      {accessStatus && <AccessMessage status={accessStatus} />}

      {!accessStatus && loading && <p className="sales-pricing__status" role="status">Loading products…</p>}

      {!accessStatus && loadError && (
        <div className="sales-pricing__error" role="alert">
          <p className="mb-2">{loadError.message}</p>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={reload}>Try again</button>
        </div>
      )}

      {!accessStatus && !loading && !loadError && (
        <>
          {notice && <p className="sales-pricing__notice" role="status">{notice}</p>}

          <div className="sales-pricing__toolbar">
            <div className="sales-pricing__filters" role="group" aria-label="Filter by status">
              {FILTERS.map((option) => (
                <button key={option.value} type="button"
                  className={`btn btn-sm ${filter === option.value ? 'btn-primary' : 'btn-outline-primary'}`}
                  aria-pressed={filter === option.value} onClick={() => setFilter(option.value)}>
                  {option.label}
                  {option.value === 'awaiting_price' && awaitingCount > 0 && ` (${awaitingCount})`}
                </button>
              ))}
            </div>
            <label className="sales-pricing__search">
              <span className="visually-hidden">Search products</span>
              <input type="search" className="form-control" placeholder="Search name, serial or model"
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <button type="button" className="btn btn-link btn-sm" onClick={reload}>Refresh</button>
          </div>

          {products.length === 0 && (
            <p className="sales-pricing__empty" role="status">There are no products to price yet.</p>
          )}
          {products.length > 0 && visible.length === 0 && (
            <p className="sales-pricing__empty" role="status">No products match this filter.</p>
          )}

          <ul className="sales-pricing__list">
            {visible.map((product) => {
              const awaiting = product.listingState === 'awaiting_price'
              const saving = savingId === product.id
              const inputId = `price-${product.id}`
              const errorId = `price-error-${product.id}`
              const rowError = rowErrors[product.id]
              return (
                <li key={product.id} className="sales-price-card" data-state={product.listingState}>
                  <div className="sales-price-card__header">
                    <div>
                      <h2>{product.name}</h2>
                      <p className="sales-price-card__meta">
                        #{product.id} · Serial {product.serialNumber} · Model {product.model}
                        {product.category?.name && ` · ${product.category.name}`}
                      </p>
                    </div>
                    <span className="sales-price-card__state" data-state={product.listingState}>
                      {awaiting ? 'Awaiting price' : 'Listed'}
                    </span>
                  </div>

                  <dl className="sales-price-card__facts">
                    <div>
                      <dt>Current price</dt>
                      <dd>{awaiting ? 'Not priced yet' : formatPrice(product.price)}</dd>
                    </div>
                    <div>
                      <dt>Stock</dt>
                      <dd>{product.stockQuantity}</dd>
                    </div>
                  </dl>

                  <form className="sales-price-card__form" onSubmit={(event) => handleSave(event, product)} noValidate>
                    <label htmlFor={inputId}>{awaiting ? 'First price (TRY)' : 'New price (TRY)'}</label>
                    <div className="sales-price-card__controls">
                      <input id={inputId} className={`form-control ${rowError ? 'is-invalid' : ''}`}
                        inputMode="decimal" autoComplete="off" placeholder={awaiting ? '0.00' : toFixedPrice(product.price)}
                        value={drafts[product.id] ?? ''} disabled={saving}
                        aria-invalid={Boolean(rowError)} aria-describedby={rowError ? errorId : undefined}
                        onChange={(event) => setDrafts((values) => ({ ...values, [product.id]: event.target.value }))} />
                      <button type="submit" className="btn btn-primary" disabled={savingId !== null}>
                        {saving ? 'Saving…' : awaiting ? 'Publish with price' : 'Update price'}
                      </button>
                    </div>
                    {rowError && <p id={errorId} className="sales-price-card__error" role="alert">{rowError}</p>}
                  </form>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
