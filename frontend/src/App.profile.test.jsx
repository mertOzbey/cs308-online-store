// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'

const alice = {
  id: 11, role: 'CUSTOMER', name: 'Alice Example', email: 'alice@example.test',
  homeAddress: '11 Example Street',
}
const bob = {
  id: 22, role: 'CUSTOMER', name: 'Bob Example', email: 'bob@example.test',
  homeAddress: '22 Example Street',
}

const reply = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
})
const accountReply = (user) => reply({ user }, user ? 200 : 401)

function mockApi(initialUser, checks = []) {
  let currentUser = initialUser
  const fetchMock = vi.fn(async (url, options) => {
    if (url === '/api/auth/me') {
      return checks.length ? checks.shift()(options) : accountReply(currentUser)
    }
    if (url === '/api/auth/login') {
      currentUser = JSON.parse(options.body).email === bob.email ? bob : alice
      return accountReply(currentUser)
    }
    if (url === '/api/auth/logout') {
      currentUser = null
      return reply(null, 204)
    }
    if (url === '/api/favorites') return reply([])
    throw new Error(`Unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function open(path = '/profile') {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

async function signIn(user) {
  await screen.findByRole('heading', { name: 'Welcome back' })
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: user.email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('redirects a guest to login and returns to the requested profile', async () => {
  mockApi(null)
  open('/profile?userId=22')
  await screen.findByRole('heading', { name: 'Welcome back' })
  expect(screen.queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument()
  await signIn(alice)
  expect(await screen.findByText(alice.homeAddress)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'My profile' })).toHaveAttribute('href', '/profile')
})

it('shows only the current customer’s profile fields, even with a different user ID in the URL', async () => {
  const fetchMock = mockApi({ ...alice, token: 'private-token', passwordHash: 'private-hash', taxId: 'private-id' })
  open('/profile?userId=22')
  expect(await screen.findByText(alice.homeAddress)).toBeInTheDocument()
  const profile = within(screen.getByRole('region', { name: 'My profile' }))
  for (const field of ['Full name', 'Email address', 'Home address', alice.name, alice.email]) {
    expect(profile.getByText(field)).toBeInTheDocument()
  }
  expect(profile.queryByText(/private-|22 Example Street/)).not.toBeInTheDocument()
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', '/api/auth/me'])
})

it.each(['PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT'])('denies access for %s', async (role) => {
  mockApi({ ...alice, role })
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Your account cannot access this page.')
  expect(screen.queryByText(alice.homeAddress)).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument()
  if (role === 'PRODUCT_MANAGER') expect(screen.getByRole('link', { name: 'Inventory' })).toBeInTheDocument()
})

it.each([0, 1])('retries a temporary account service error during request %i', async (failedRequest) => {
  const checks = [() => accountReply(alice), () => accountReply(alice)]
  checks[failedRequest] = () => reply({ error: 'Service unavailable' }, 503)
  mockApi(alice, checks)
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Your profile could not be loaded')
  expect(screen.queryByRole('heading', { name: 'Welcome back' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(alice.homeAddress)).toBeInTheDocument()
})

it('shows a sign-in prompt when the previously confirmed session expires', async () => {
  mockApi(alice, [() => accountReply(alice), () => accountReply(null)])
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Your session has expired.')
  expect(screen.queryByText(alice.homeAddress)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: 'Sign in' }))
  await signIn(bob)
  expect(await screen.findByText(bob.homeAddress)).toBeInTheDocument()
})

it('removes visible details on sign-out and displays only the next account', async () => {
  mockApi(alice)
  open()
  expect(await screen.findByText(alice.homeAddress)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(screen.queryByText(alice.homeAddress)).not.toBeInTheDocument()
  await signIn(bob)
  expect(await screen.findByText(bob.homeAddress)).toBeInTheDocument()
  expect(screen.queryByText(alice.email)).not.toBeInTheDocument()
})

it('ignores a previous profile response even if it resolves after the next sign-in', async () => {
  let finishOldRequest
  let oldSignal
  mockApi(alice, [
    () => accountReply(alice),
    ({ signal }) => {
      oldSignal = signal
      return new Promise((resolve) => { finishOldRequest = resolve })
    },
  ])
  open()
  expect(await screen.findByText('Loading your profile…')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await signIn(bob)
  expect(await screen.findByText(bob.homeAddress)).toBeInTheDocument()
  expect(oldSignal.aborted).toBe(true)
  await act(async () => finishOldRequest(accountReply(alice)))
  expect(screen.getByText(bob.homeAddress)).toBeInTheDocument()
  expect(screen.queryByText(alice.homeAddress)).not.toBeInTheDocument()
})

it('does not show details when the server confirms a different account than the current shell', async () => {
  mockApi(alice, [() => accountReply(alice), () => accountReply(bob)])
  open()
  expect(await screen.findByRole('alert')).toHaveTextContent('Your signed-in account has changed.')
  expect(screen.queryByText(alice.homeAddress)).not.toBeInTheDocument()
  expect(screen.queryByText(bob.homeAddress)).not.toBeInTheDocument()
})
