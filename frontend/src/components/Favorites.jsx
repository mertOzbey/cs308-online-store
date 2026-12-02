import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation, useOutletContext } from 'react-router-dom'
import { requestFavorites } from '../api/favorites.js'

export function FavoritesLayout({ account }) {
  const location = useLocation()
  const onFavoritesPage = location.pathname === '/favorites'
  const isCustomer = account?.role === 'CUSTOMER'
  const [products, setProducts] = useState(null)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(new Set())
  const pending = useRef(new Set())

  function reportFailure(err) {
    if (err.status === 401) {
      setExpired(true)
      setProducts(null)
    } else {
      setError('Favorites could not be updated or loaded. Please try again.')
    }
  }

  useEffect(() => {
    if (!isCustomer) return
    const controller = new AbortController()
    requestFavorites({ signal: controller.signal })
      .then(list => {
        if (!controller.signal.aborted) {
          setProducts(list)
          setError('')
          setExpired(false)
        }
      })
      .catch(err => { if (!controller.signal.aborted) reportFailure(err) })
    return () => controller.abort()
  }, [isCustomer, onFavoritesPage, revision])

  function reload() {
    setRevision(value => value + 1)
  }

  async function change(product, saved) {
    const productId = product.id
    if (pending.current.has(productId)) return
    pending.current.add(productId)
    setBusy(new Set(pending.current))
    try {
      await requestFavorites({ productId, method: saved ? 'DELETE' : 'PUT' })
      setProducts(current => {
        const remaining = (current ?? []).filter(item => item.id !== productId)
        return saved ? remaining : [...remaining, product]
      })
      // Re-read the catalog so prices, stock and concurrent changes reflect the server.
      reload()
    } catch (err) {
      reportFailure(err)
    } finally {
      pending.current.delete(productId)
      setBusy(new Set(pending.current))
    }
  }

  const returnTo = location.pathname + location.search
  return (
    <>
      {error && !expired && <p role="alert">{error} <button type="button" className="btn btn-link" onClick={reload}>Retry favorites</button></p>}
      <Outlet context={{ account, products, busy, change, expired, returnTo, error }} />
    </>
  )
}

export function FavoriteControl({ product }) {
  const favorites = useOutletContext()
  if (!favorites || favorites.account === undefined) return null
  const { account, products, busy, change, expired, returnTo } = favorites
  if (!account || expired) {
    return <Link className="btn btn-link" to="/login" state={{ returnTo }}>Sign in to save favorites</Link>
  }
  if (account.role !== 'CUSTOMER') return null
  const saved = products?.some(item => item.id === product.id) ?? false
  const action = saved ? 'Remove from favorites' : 'Add to favorites'
  return (
    <button type="button" className="btn btn-outline-secondary" disabled={!products || busy.has(product.id)}
      aria-label={action + ' — ' + product.name} onClick={() => change(product, saved)}>
      <i aria-hidden="true" className={saved ? 'bi bi-heart-fill' : 'bi bi-heart'} /> {action}
    </button>
  )
}
