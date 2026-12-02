import { FavoritesLayout } from './components/Favorites.jsx'
import FavoritesPage from './pages/FavoritesPage.jsx'
import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useNavigate, useLocation } from 'react-router-dom'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Home from './pages/Home'
import ProductListPage from './pages/ProductListPage.jsx'
import ProductDetailPage from './pages/ProductDetailPage.jsx'
import Placeholder from './pages/Placeholder'
import CartPage from './pages/CartPage.jsx'
import CheckoutPage from './pages/CheckoutPage.jsx'
import InvoicePage from './pages/InvoicePage.jsx'
import OrdersPage from './pages/OrdersPage.jsx'
import AdminDeliveriesPage from './pages/AdminDeliveriesPage.jsx'
import AdminModerationPage from './pages/AdminModerationPage.jsx'
import { LoginPage, RegisterPage } from './pages/AuthPage.jsx'
import { useCart } from './hooks/useCart.js'
import { getAccount, signOut } from './api/auth.js'
import { submitCheckout } from './api/checkout.js'

function AdminDeliveriesRoute({ account }) {
  const location = useLocation()

  if (account === undefined) {
    return <p role="status">Checking your session…</p>
  }

  if (!account) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo: location.pathname }}
      />
    )
  }

  if (account.role !== 'PRODUCT_MANAGER') {
    return <Navigate to="/" replace />
  }

  return <AdminDeliveriesPage />
}

function AdminModerationRoute({ account }) {
  const location = useLocation()

  if (account === undefined) {
    return <p role="status">Checking your session…</p>
  }

  if (!account) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo: location.pathname }}
      />
    )
  }

  if (account.role !== 'PRODUCT_MANAGER') {
    return <Navigate to="/" replace />
  }

  return <AdminModerationPage key={account.id} />
}

function CheckoutRoute({ account, cart }) {
  const navigate = useNavigate()
  if (account === undefined) {
    return <p role="status">Checking your session…</p>
  }

  if (!account) {
    return <Navigate to="/login" replace state={{ returnTo: '/checkout' }} />
  }

  return (
    <CheckoutPage
      cart={cart}
      submitCheckout={submitCheckout}
      onSuccess={(orderId) => {
        cart.clearCart()
        navigate(`/orders/${orderId}/invoice`, { replace: true })
      }}
    />
  )
}

function OrdersRoute({ account }) {
  const location = useLocation()

  if (account === undefined) {
    return <p role="status">Checking your session…</p>
  }

  if (!account) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo: location.pathname }}
      />
    )
  }

  // Remount on account change so the previous customer's history never flashes.
  return <OrdersPage key={account.id} />
}

function InvoiceRoute({ account }) {
  const location = useLocation()

  if (account === undefined) {
    return <p role="status">Checking your session…</p>
  }

  if (!account) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ returnTo: location.pathname }}
      />
    )
  }

  return <InvoicePage key={account.id} />
}

function App() {
  const cart = useCart()
  const [account, setAccount] = useState(undefined)

  useEffect(() => {
    const controller = new AbortController()
    getAccount(controller.signal)
      .catch(() => null)
      .then((user) => {
        if (!controller.signal.aborted) {
          setAccount((current) => current === undefined ? user : current)
        }
      })
    return () => controller.abort()
  }, [])

  async function handleSignOut() {
    await signOut()
    setAccount(null)
  }

  return (
    <div className="app-shell">
      <Navbar cartItemCount={cart.count} account={account} onSignOut={handleSignOut} />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route element={<FavoritesLayout key={account?.id ?? 'guest'} account={account} />}>
            <Route path="/products" element={<ProductListPage onAddToCart={cart.addItem} cartBusy={cart.busy} cartMessage={cart.message} />} />
            <Route
              path="/products/:productId"
              element={
                <ProductDetailPage
                  account={account}
                  onAddToCart={cart.addItem}
                  cartBusy={cart.busy}
                  cartMessage={cart.message}
                />
              }
            />
            <Route path="/favorites" element={<FavoritesPage cart={cart} />} />
          </Route>
          <Route path="/cart"  element={<CartPage cart={cart} account={account} />} />
          <Route path="/checkout" element={<CheckoutRoute account={account} cart={cart} />} />
          <Route path="/orders" element={<OrdersRoute account={account} />} />
          <Route path="/orders/:orderId/invoice" element={<InvoiceRoute account={account} />} />
          <Route
            path="/admin/deliveries"
            element={<AdminDeliveriesRoute account={account} />}
          />
          <Route
            path="/admin/moderation"
            element={<AdminModerationRoute account={account} />}
          />
          <Route path="/login" element={<LoginPage onLogin={setAccount} returnTo={cart.count > 0 ? '/cart' : '/products'} />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/about" element={<Placeholder title="About" />} />
          <Route path="/contact" element={<Placeholder title="Contact" />} />
          <Route path="/faq" element={<Placeholder title="FAQ" />} />
        </Routes>
      </main>
      <Footer />
    </div>
  )
}

export default App
