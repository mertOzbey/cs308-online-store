import { Link, Navigate, useOutletContext } from 'react-router-dom'
import ProductCard from '../components/ProductCard.jsx'
import './ProductListPage.css'

export default function FavoritesPage({ cart }) {
  const { account, products, expired, error } = useOutletContext()
  if (account === undefined) return <p role="status">Checking your session…</p>
  if (!account || expired) return <Navigate to="/login" replace state={{ returnTo: '/favorites' }} />
  if (account.role !== 'CUSTOMER') return <Navigate to="/products" replace />
  return (
    <section className="product-list-page" aria-labelledby="favorites-title">
      <header className="product-list-page__header"><h1 id="favorites-title">Favorites</h1></header>
      {!products && !error && <p role="status">Loading favorites…</p>}
      {products?.length === 0 && <div className="product-list-page__message">
        <p>You haven’t saved any favorites yet.</p>
        <Link to="/products">Browse products</Link>
      </div>}
      {cart.message && <p role="status">{cart.message}</p>}
      {products?.length > 0 && <div className="product-grid">
        {products.map(product => <ProductCard key={product.id} product={product} showDetailLink
          onAddToCart={cart.addItem} cartBusy={cart.busy} />)}
      </div>}
    </section>
  )
}
