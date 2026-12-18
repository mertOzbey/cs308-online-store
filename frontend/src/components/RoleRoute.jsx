import { Link, Navigate, useLocation } from 'react-router-dom'

// UX boundary only. Every protected API must also authorize the server session.
export default function RoleRoute({ account, roles, forbiddenTo, children }) {
  const location = useLocation()
  if (account === undefined) return <p role="status">Checking your session…</p>
  if (!account) {
    return <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search }} />
  }
  if (!roles.includes(account.role)) {
    if (forbiddenTo) return <Navigate to={forbiddenTo} replace />
    return <section><p role="alert">Your account cannot access this page.</p><Link to="/">Return to home</Link></section>
  }
  return children
}
