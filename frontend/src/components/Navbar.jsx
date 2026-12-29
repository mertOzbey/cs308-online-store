import { useState } from 'react'
import { Link, NavLink, useMatch, useNavigate } from 'react-router-dom'

function Navbar({ cartItemCount = 0, account, onSignOut }) {
  const [isOpen, setIsOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const navigate = useNavigate()
  const isProductList = useMatch('/products')

  const closeMenu = () => setIsOpen(false)

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await onSignOut()
      closeMenu()
    } catch (error) {
      setSignOutError(error.message)
    } finally {
      setSigningOut(false)
    }
  }

  if (account?.role === 'PRODUCT_MANAGER') {
    return <nav className="border-bottom bg-body-tertiary" aria-label="Store management">
      <div className="container d-flex flex-wrap gap-3 align-items-center py-3">
        <Link className="navbar-brand fw-semibold" to="/admin">Sulina Management</Link>
        <NavLink to="/admin" end>Inventory</NavLink>
        <NavLink to="/admin/deliveries">Deliveries</NavLink>
        <NavLink to="/admin/moderation">Comment moderation</NavLink>
        <span className="ms-auto small">{account.name}</span>
        <button className="btn btn-sm btn-outline-primary" onClick={handleSignOut} disabled={signingOut}>Sign out</button>
        {signOutError && <p role="alert">{signOutError}</p>}
      </div>
    </nav>
  }

  if (account?.role === 'SUPPORT_AGENT') {
    return <nav className="border-bottom bg-body-tertiary" aria-label="Support desk">
      <div className="container d-flex flex-wrap gap-3 align-items-center py-3">
        <Link className="navbar-brand fw-semibold" to="/support">Sulina Support</Link>
        <NavLink to="/support" end>Conversations</NavLink>
        <span className="ms-auto small">{account.name}</span>
        <button className="btn btn-sm btn-outline-primary" onClick={handleSignOut} disabled={signingOut}>Sign out</button>
        {signOutError && <p role="alert">{signOutError}</p>}
      </div>
    </nav>
  }

  if (account?.role === 'SALES_MANAGER') {
    return <nav className="border-bottom bg-body-tertiary" aria-label="Sales management">
      <div className="container d-flex flex-wrap gap-3 align-items-center py-3">
        <Link className="navbar-brand fw-semibold" to="/sales">Sulina Sales</Link>
        <NavLink to="/sales" end>Pricing</NavLink>
        <NavLink to="/sales/returns">Returns</NavLink>
        <NavLink to="/sales/invoices">Invoices</NavLink>
        <NavLink to="/sales/reports">Reports</NavLink>
        <NavLink to="/products">Storefront</NavLink>
        <span className="ms-auto small">{account.name}</span>
        <button className="btn btn-sm btn-outline-primary" onClick={handleSignOut} disabled={signingOut}>Sign out</button>
        {signOutError && <p role="alert">{signOutError}</p>}
      </div>
    </nav>
  }

  return (
    <nav
      className="navbar navbar-expand-lg sticky-top"
      style={{
        backgroundColor: 'var(--color-navbar-bg)',
        minHeight: 'var(--navbar-height)',
        borderBottom: '1px solid var(--color-border)',
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      <div className="container" style={{ maxWidth: 'var(--layout-max-width)' }}>
        <Link
          className="navbar-brand d-flex align-items-center py-1"
          to="/"
          onClick={closeMenu}
          aria-label="Sulina Exclusive home"
        >
          <img
            src="/brand/logo-header-dark.svg"
            alt="Sulina Exclusive"
            className="d-none d-sm-block"
            style={{ width: '180px', height: 'auto' }}
          />
          <img
            src="/brand/logo-wordmark.svg"
            alt="Sulina Exclusive"
            className="d-sm-none"
            style={{ width: '130px', height: 'auto' }}
          />
        </Link>

        <button
          className="navbar-toggler border-0"
          type="button"
          aria-controls="mainNavbar"
          aria-expanded={isOpen}
          aria-label="Toggle navigation"
          onClick={() => setIsOpen((open) => !open)}
          style={{ color: 'var(--color-plum)' }}
        >
          <i className={`bi ${isOpen ? 'bi-x-lg' : 'bi-list'} fs-3`} />
        </button>

        <div
          className={`collapse navbar-collapse ${isOpen ? 'show' : ''}`}
          id="mainNavbar"
        >
          <ul className="navbar-nav me-auto mb-2 mb-lg-0 gap-lg-1">
            <li className="nav-item">
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  `nav-link px-3 ${isActive ? 'fw-semibold' : ''}`
                }
                style={{ color: 'var(--color-navbar-link)' }}
                onClick={closeMenu}
              >
                Home
              </NavLink>
            </li>
            <li className="nav-item">
              <NavLink
                to="/products"
                className={({ isActive }) =>
                  `nav-link px-3 ${isActive ? 'fw-semibold' : ''}`
                }
                style={{ color: 'var(--color-navbar-link)' }}
                onClick={closeMenu}
              >
                Products
              </NavLink>
            </li>
            {(!account || account.role === 'CUSTOMER') && (
              <li className="nav-item">
                <NavLink to="/favorites" className="nav-link px-3" onClick={closeMenu}>Favorites</NavLink>
              </li>
            )}
            {account && (
              <li className="nav-item">
                <NavLink
                  to="/orders"
                  className={({ isActive }) =>
                    `nav-link px-3 ${isActive ? 'fw-semibold' : ''}`
                  }
                  style={{ color: 'var(--color-navbar-link)' }}
                  onClick={closeMenu}
                >
                  Orders
                </NavLink>
              </li>
            )}
            {account?.role === 'CUSTOMER' && (
              <li className="nav-item">
                <NavLink to="/profile" className="nav-link px-3" onClick={closeMenu}>My profile</NavLink>
              </li>
            )}
          </ul>

          {!isProductList && (
            <form
              className="d-flex my-3 my-lg-0 me-lg-3"
              role="search"
              onSubmit={(event) => {
                event.preventDefault()
                const query = new FormData(event.currentTarget).get('q').trim()
                navigate(query ? `/products?${new URLSearchParams({ q: query })}` : '/products')
                closeMenu()
              }}
            >
              <div className="input-group">
                <input
                  type="search"
                  name="q"
                  className="form-control"
                  placeholder="Search beauty products..."
                  aria-label="Search beauty products"
                  style={{
                    borderColor: 'var(--color-border)',
                    backgroundColor: 'var(--color-surface)',
                    borderRadius: 'var(--radius-sm) 0 0 var(--radius-sm)',
                  }}
                />
                <button
                  className="btn btn-primary"
                  type="submit"
                  aria-label="Submit search"
                >
                  <i className="bi bi-search" aria-hidden="true" />
                </button>
              </div>
            </form>
          )}

          <div className="d-flex align-items-center gap-3 pb-3 pb-lg-0">
            <Link
              to="/cart"
              className="position-relative text-decoration-none"
              aria-label={`Cart with ${cartItemCount} items`}
              onClick={closeMenu}
              style={{ color: 'var(--color-navbar-link)' }}
            >
              <i className="bi bi-bag fs-4" aria-hidden="true" />
              {cartItemCount > 0 && (
                <span
                  className="position-absolute top-0 start-100 translate-middle badge rounded-pill"
                  style={{
                    backgroundColor: 'var(--color-badge)',
                    fontSize: '0.65rem',
                  }}
                >
                  {cartItemCount > 99 ? '99+' : cartItemCount}
                </span>
              )}
            </Link>

            {account ? (
              <div>
                <span className="small me-2">{account.name}</span>
                <button type="button" className="btn btn-sm btn-primary px-3"
                  onClick={handleSignOut} disabled={signingOut}>
                  {signingOut ? 'Signing out…' : 'Sign out'}
                </button>
                {signOutError && <p className="text-danger small mb-0" role="alert">{signOutError}</p>}
              </div>
            ) : (
              <Link to="/login" className="btn btn-sm btn-primary px-3" onClick={closeMenu}>
                Login
              </Link>
            )}
          </div>
        </div>
      </div>
    </nav>
  )
}

export default Navbar
