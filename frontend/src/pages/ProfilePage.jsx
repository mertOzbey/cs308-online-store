import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { getAccount } from '../api/auth.js'
import RoleRoute from '../components/RoleRoute.jsx'
import './ProfilePage.css'

function ProfileLayout({ children }) {
  return (
    <section className="profile-page" aria-labelledby="profile-title">
      <p className="profile-page__eyebrow">YOUR SULINA ACCOUNT</p>
      <h1 id="profile-title">My profile</h1>
      {children}
    </section>
  )
}

export function ProfileNotice({ message, onRetry, signIn = false }) {
  const { pathname, search } = useLocation()
  return (
    <ProfileLayout>
      <p role={onRetry || signIn ? 'alert' : 'status'}>
        {message ?? 'Your profile could not be loaded. Please try again.'}
      </p>
      {onRetry && <button type="button" className="btn btn-primary" onClick={onRetry}>Try again</button>}
      {signIn && <Link className="btn btn-primary" to="/login" state={{ returnTo: pathname + search }}>Sign in</Link>}
    </ProfileLayout>
  )
}

export default function ProfilePage({ accountId }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    // Recheck on entry so a stale app session cannot expose cached details.
    getAccount(controller.signal).then((user) => {
      if (!controller.signal.aborted) setResult({ attempt, user })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ attempt, failed: true })
    })
    return () => controller.abort()
  }, [attempt])

  if (result?.attempt !== attempt) return <ProfileNotice message="Loading your profile…" />
  if (result.failed) return <ProfileNotice onRetry={() => setAttempt((value) => value + 1)} />
  if (!result.user) return <ProfileNotice message="Your session has expired. Please sign in again." signIn />
  if (result.user.id !== accountId) {
    return <ProfileNotice message="Your signed-in account has changed. Please sign in again." signIn />
  }

  const { name, email, homeAddress } = result.user
  return (
    <RoleRoute account={result.user} roles={['CUSTOMER']}>
      <ProfileLayout>
        <p>View the contact details for your account.</p>
        <dl className="profile-page__details">
          <div><dt>Full name</dt><dd>{name}</dd></div>
          <div><dt>Email address</dt><dd>{email}</dd></div>
          <div><dt>Home address</dt><dd>{homeAddress}</dd></div>
        </dl>
      </ProfileLayout>
    </RoleRoute>
  )
}
