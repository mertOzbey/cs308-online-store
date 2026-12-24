import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listPricingProducts, toFixedPrice, updateProductPrice, validatePriceInput } from '../api/pricing.js'
import { applyDiscountCampaign, endDiscountCampaign, listDiscountCampaigns } from '../api/discounts.js'
import { formatPrice } from '../utils/productFormat.js'
import { previewDiscountedPrice } from '../utils/discountPreview.js'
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
  const [campaigns, setCampaigns] = useState([])
  const [drafts, setDrafts] = useState({})
  const [rowErrors, setRowErrors] = useState({})
  const [savingId, setSavingId] = useState(null)
  const [notice, setNotice] = useState('')
  const [accessStatus, setAccessStatus] = useState(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() => new Set())
  const [discountRate, setDiscountRate] = useState('')
  const [discountBusy, setDiscountBusy] = useState(false)
  const [discountError, setDiscountError] = useState('')
  const [pendingConfirm, setPendingConfirm] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      listPricingProducts(controller.signal),
      listDiscountCampaigns(controller.signal),
    ])
      .then(([rows, discountRows]) => {
        if (controller.signal.aborted) return
        setProducts(rows)
        setCampaigns(discountRows)
        setResult({ attempt })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401 || error.status === 403) setAccessStatus(error.status)
        setResult({ attempt, error })
      })
    return () => controller.abort()
  }, [attempt])

  const activeCampaigns = useMemo(() => campaigns.filter((campaign) => campaign.state === 'active'), [campaigns])
  const discountedProductIds = useMemo(() => {
    const ids = new Set()
    for (const campaign of activeCampaigns) {
      for (const item of campaign.items) ids.add(item.productId)
    }
    return ids
  }, [activeCampaigns])

  const loading = result?.attempt !== attempt
  const loadError = !loading ? result?.error : null
  const awaitingCount = products.filter((product) => product.listingState === 'awaiting_price').length
  const search = query.trim().toLowerCase()
  const visible = products.filter((product) =>
    (filter === 'all' || product.listingState === filter) &&
    (!search || `${product.name} ${product.serialNumber} ${product.model}`.toLowerCase().includes(search)))

  const selectedProducts = products.filter((product) => selected.has(product.id))
  const previewLines = selectedProducts.map((product) => {
    const previousPrice = toFixedPrice(product.price)
  const nextPrice = previewDiscountedPrice(previousPrice, discountRate.trim())
    return { product, previousPrice, nextPrice }
  })
  const validPreview = previewLines.length > 0 && previewLines.every((line) => line.nextPrice)

  // After a successful campaign change the list refreshes but keeps the success notice.
  function reload({ keepNotice = false } = {}) {
    if (!keepNotice) setNotice('')
    setRowErrors({})
    setDiscountError('')
    setSelected(new Set())
    setAttempt((value) => value + 1)
  }

  function replaceProduct(updated) {
    setProducts((rows) => rows.map((row) => (row.id === updated.id ? updated : row)))
  }

  function dropProduct(id) {
    setProducts((rows) => rows.filter((row) => row.id !== id))
    setDrafts(({ [id]: _removed, ...rest }) => rest)
    setSelected((current) => {
      if (!current.has(id)) return current
      const next = new Set(current)
      next.delete(id)
      return next
    })
  }

  function toggleSelected(product) {
    if (product.listingState !== 'listed' || discountedProductIds.has(product.id)) return
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(product.id)) next.delete(product.id)
      else next.add(product.id)
      return next
    })
  }

  async function handleSave(event, product) {
    event.preventDefault()
    if (savingId !== null || discountedProductIds.has(product.id)) return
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
      } else if (error.code === 'PRODUCT_IN_ACTIVE_CAMPAIGN') {
        setRowErrors((errors) => ({ ...errors, [product.id]:
          'This product is discounted. End the campaign before changing its price.' }))
        setAttempt((value) => value + 1)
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

  async function confirmDiscountAction() {
    if (!pendingConfirm || discountBusy) return
    setDiscountBusy(true)
    setDiscountError('')
    try {
      if (pendingConfirm.type === 'apply') {
        const campaign = await applyDiscountCampaign({
          idempotencyKey: crypto.randomUUID(),
          rate: discountRate.trim(),
          products: previewLines.map(({ product, previousPrice }) => ({
            productId: product.id,
            previousPrice,
          })),
        })
        setNotice(`Discount applied at ${campaign.rate}% on ${campaign.items.length} product(s).`)
        setDiscountRate('')
        setSelected(new Set())
      } else {
        await endDiscountCampaign(pendingConfirm.campaignId)
        setNotice('Discount campaign ended and normal prices were restored where possible.')
      }
      setPendingConfirm(null)
      reload({ keepNotice: true })
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        setAccessStatus(error.status)
      } else {
        setDiscountError(error.message)
      }
    } finally {
      setDiscountBusy(false)
    }
  }

  return (
    <section className="sales-pricing" aria-labelledby="sales-pricing-title">
      <p className="sales-pricing__eyebrow">SALES MANAGER</p>
      <h1 id="sales-pricing-title">Pricing</h1>
      <p className="sales-pricing__intro">
        Set the first price to publish new products, update listed prices, or run a temporary discount campaign.
        Prices are in Turkish lira. Past orders and invoices keep the price that was paid.
      </p>

      {accessStatus && <AccessMessage status={accessStatus} />}

      {!accessStatus && loading && <p className="sales-pricing__status" role="status">Loading products…</p>}

      {!accessStatus && loadError && (
        <div className="sales-pricing__error" role="alert">
          <p className="mb-2">{loadError.message}</p>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => reload()}>Try again</button>
        </div>
      )}

      {!accessStatus && !loading && !loadError && (
        <>
          {notice && <p className="sales-pricing__notice" role="status">{notice}</p>}
          {discountError && <div className="sales-pricing__error" role="alert"><p className="mb-0">{discountError}</p></div>}

          <section className="sales-pricing__discounts" aria-labelledby="sales-discounts-title">
            <h2 id="sales-discounts-title">Discount campaigns</h2>
            {activeCampaigns.length === 0 ? (
              <p className="sales-pricing__hint">No active discounts.</p>
            ) : (
              <ul className="sales-pricing__campaigns">
                {activeCampaigns.map((campaign) => (
                  <li key={campaign.id}>
                    <div>
                      <strong>{campaign.rate}%</strong>
                      <span> · {campaign.items.length} product(s)</span>
                    </div>
                    <button type="button" className="btn btn-outline-danger btn-sm" disabled={discountBusy}
                      onClick={() => setPendingConfirm({ type: 'end', campaignId: campaign.id })}>
                      End campaign
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="sales-pricing__discount-form">
              <label>
                Discount rate (%)
                <input className="form-control" inputMode="decimal" value={discountRate}
                  disabled={discountBusy} placeholder="25"
                  onChange={(event) => setDiscountRate(event.target.value)} />
              </label>
              <button type="button" className="btn btn-primary" disabled={discountBusy || !validPreview}
                onClick={() => setPendingConfirm({ type: 'apply' })}>
                {discountBusy ? 'Working…' : `Apply to ${selected.size} product(s)`}
              </button>
            </div>

            {selectedProducts.length > 0 && (
              <ul className="sales-pricing__preview">
                {previewLines.map(({ product, previousPrice, nextPrice }) => (
                  <li key={product.id}>
                    <span>{product.name}</span>
                    <span>
                      {formatPrice(previousPrice)}
                      {' → '}
                      {nextPrice ? formatPrice(nextPrice) : 'Invalid rate'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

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
            <button type="button" className="btn btn-link btn-sm" onClick={() => reload()}>Refresh</button>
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
              const discounted = discountedProductIds.has(product.id)
              const saving = savingId === product.id
              const inputId = `price-${product.id}`
              const errorId = `price-error-${product.id}`
              const rowError = rowErrors[product.id]
              const checked = selected.has(product.id)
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
                      {awaiting ? 'Awaiting price' : discounted ? 'Discounted' : 'Listed'}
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

                  {!awaiting && (
                    <label className="sales-price-card__select">
                      <input type="checkbox" checked={checked} disabled={discountBusy || discounted}
                        onChange={() => toggleSelected(product)} />
                      Include in discount selection
                    </label>
                  )}

                  <form className="sales-price-card__form" onSubmit={(event) => handleSave(event, product)} noValidate>
                    <label htmlFor={inputId}>{awaiting ? 'First price (TRY)' : 'New price (TRY)'}</label>
                    <div className="sales-price-card__controls">
                      <input id={inputId} className={`form-control ${rowError ? 'is-invalid' : ''}`}
                        inputMode="decimal" autoComplete="off" placeholder={awaiting ? '0.00' : toFixedPrice(product.price)}
                        value={drafts[product.id] ?? ''} disabled={saving || discounted}
                        aria-invalid={Boolean(rowError)} aria-describedby={rowError ? errorId : undefined}
                        onChange={(event) => setDrafts((values) => ({ ...values, [product.id]: event.target.value }))} />
                      <button type="submit" className="btn btn-primary" disabled={savingId !== null || discounted}>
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

      {pendingConfirm && (
        <div className="sales-pricing__confirm" role="dialog" aria-modal="true" aria-labelledby="sales-pricing-confirm">
          <div className="sales-pricing__confirm-card">
            <h2 id="sales-pricing-confirm">{pendingConfirm.type === 'apply' ? 'Apply discount?' : 'End campaign?'}</h2>
            <p>
              {pendingConfirm.type === 'apply'
                ? `Apply ${discountRate.trim()}% to ${selected.size} listed product(s)? Customers will see the new price immediately.`
                : 'End this campaign and restore the original prices where they have not changed?'}
            </p>
            <div className="sales-pricing__confirm-actions">
              <button type="button" className="btn btn-outline-secondary" disabled={discountBusy}
                onClick={() => setPendingConfirm(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={discountBusy}
                onClick={confirmDiscountAction}>
                {discountBusy ? 'Working…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}