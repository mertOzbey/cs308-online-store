import { FavoritesLayout } from './components/Favorites.jsx'
import FavoritesPage from './pages/FavoritesPage.jsx'
import { useEffect, useRef, useState } from 'react'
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
import ProfilePage, { ProfileNotice } from './pages/ProfilePage.jsx'
import AdminCatalogPage from './pages/AdminCatalogPage.jsx'
import AdminDeliveriesPage from './pages/AdminDeliveriesPage.jsx'
import AdminModerationPage from './pages/AdminModerationPage.jsx'
import SalesPricingPage from './pages/SalesPricingPage.jsx'
import SalesReturnsPage from './pages/SalesReturnsPage.jsx'
import SalesInvoicesPage from './pages/SalesInvoicesPage.jsx'
import SalesReportsPage from './pages/SalesReportsPage.jsx'
import SupportAgentPage from './pages/SupportAgentPage.jsx'
import { LoginPage, RegisterPage } from './pages/AuthPage.jsx'
import { useCart } from './hooks/useCart.js'
import { getAccount, signOut } from './api/auth.js'
import { submitCheckout } from './api/checkout.js'
import RoleRoute from './components/RoleRoute.jsx'
import SupportWidget from './components/support/SupportWidget.jsx'

function ProductManagerRoute({ account, children }) {
  return <RoleRoute account={account} roles={['PRODUCT_MANAGER']} forbiddenTo="/">{children}</RoleRoute>
}

function SalesManagerRoute({ account, children }) {
  return <RoleRoute account={account} roles={['SALES_MANAGER']} forbiddenTo="/">{children}</RoleRoute>
}

function SupportAgentRoute({ account, children }) {
  return <RoleRoute account={account} roles={['SUPPORT_AGENT']} forbiddenTo="/">{children}</RoleRoute>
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
    <RoleRoute account={account} roles={['CUSTOMER']}>
      <CheckoutPage
        key={account.id}
        cart={cart}
        submitCheckout={submitCheckout}
        onSuccess={(orderId) => {
          cart.clearCart()
          navigate(`/orders/${orderId}/invoice`, { replace: true })
        }}
      />
    </RoleRoute>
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
  const isCustomer = account.role === 'CUSTOMER'
  return <OrdersPage key={account.id} canReturn={isCustomer} canCancel={isCustomer} />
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
  const location = useLocation()
  const cart = useCart()
  const [account, setAccount] = useState(undefined)
  const [accountCheckFailed, setAccountCheckFailed] = useState(false)
  const [accountCheckAttempt, setAccountCheckAttempt] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const authRevision = useRef(0)

  useEffect(() => {
    const controller = new AbortController()
    const startedAt = authRevision.current
    const isCurrent = () => !controller.signal.aborted && startedAt === authRevision.current
    getAccount(controller.signal)
      .then((user) => {
        if (isCurrent()) {
          cart.switchAccount(user?.id ?? null)
          setAccount(user)
        }
      })
      .catch(() => {
        if (!isCurrent()) return
        // Existing routes retain their guest fallback; profile can offer a retry.
        cart.switchAccount(null)
        setAccount(null)
        setAccountCheckFailed(true)
      })
    return () => controller.abort()
  }, [accountCheckAttempt])

  function retryAccountCheck() {
    setAccountCheckFailed(false)
    setAccount(undefined)
    setAccountCheckAttempt((value) => value + 1)
  }

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await signOut()
      authRevision.current++
      cart.switchAccount(null)
      setAccount(null)
    } finally {
      setSigningOut(false)
    }
  }

  function handleLogin(user) {
    authRevision.current++
    cart.switchAccount(user.id)
    setAccountCheckFailed(false)
    setAccount(user)
  }

  return (
    <div className="app-shell">
      <Navbar cartItemCount={cart.count} account={account} onSignOut={handleSignOut} />
      {account !== undefined && !accountCheckFailed && !signingOut &&
        (!account || account.role === 'CUSTOMER') &&
        !/^\/(admin|sales|support)(\/|$)/.test(location.pathname) &&
        <SupportWidget key={(account?.id ?? 'guest') + ':' + authRevision.current} account={account} cartItems={cart.items} />}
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
          <Route path="/admin" element={<ProductManagerRoute account={account}><AdminCatalogPage /></ProductManagerRoute>} />
          <Route path="/cart"  element={<CartPage cart={cart} account={account} />} />
          <Route path="/checkout" element={<CheckoutRoute account={account} cart={cart} />} />
          <Route path="/orders" element={<OrdersRoute account={account} />} />
          <Route path="/profile" element={
            signingOut ? <ProfileNotice message="Signing out…" /> :
            accountCheckFailed ? <ProfileNotice onRetry={retryAccountCheck} /> :
            account === undefined ? <ProfileNotice message="Checking your session…" /> :
            <RoleRoute account={account} roles={['CUSTOMER']}>
              <ProfilePage key={account?.id} accountId={account?.id} />
            </RoleRoute>
          } />
          <Route path="/orders/:orderId/invoice" element={<InvoiceRoute account={account} />} />
          <Route
            path="/admin/deliveries"
            element={<ProductManagerRoute account={account}><AdminDeliveriesPage key={account?.id} /></ProductManagerRoute>}
          />
          <Route
            path="/admin/moderation"
            element={<ProductManagerRoute account={account}><AdminModerationPage key={account?.id} /></ProductManagerRoute>}
          />
          <Route
            path="/sales"
            element={<SalesManagerRoute account={account}><SalesPricingPage key={account?.id} /></SalesManagerRoute>}
          />
          <Route path="/sales/returns" element={<SalesManagerRoute account={account}><SalesReturnsPage key={account?.id} /></SalesManagerRoute>} />
          <Route path="/sales/invoices" element={<SalesManagerRoute account={account}><SalesInvoicesPage key={account?.id} /></SalesManagerRoute>} />
          <Route path="/sales/reports" element={<SalesManagerRoute account={account}><SalesReportsPage key={account?.id} /></SalesManagerRoute>} />
          <Route path="/support" element={<SupportAgentRoute account={account}><SupportAgentPage key={account?.id} account={account} /></SupportAgentRoute>} />
          <Route path="/login" element={<LoginPage onLogin={handleLogin} returnTo={cart.count > 0 ? '/cart' : '/products'} />} />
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
