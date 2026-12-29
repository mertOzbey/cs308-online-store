// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'

const agent = { id: 4, name: 'Sue Support', email: 'sue@example.test', role: 'SUPPORT_AGENT' }
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

function mockSupportDesk(user = agent) {
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (url === '/api/auth/me') return reply({ user })
    if (url === '/api/support/identity' && init?.method === 'POST') return reply({ kind: user.role === 'SUPPORT_AGENT' ? 'SUPPORT_AGENT' : 'CUSTOMER', expiresAt: null })
    if (url.startsWith('/api/support/queue?')) return reply({ conversations: [{ id: 9, status: 'waiting', createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z' }], nextAfter: 9, hasMore: false })
    if (url.startsWith('/api/support/conversations?')) return reply({ conversations: [], nextAfter: 0, hasMore: false })
    if (url.startsWith('/api/categories') || url.startsWith('/api/products') || url === '/api/favorites') return reply([])
    throw new Error(`Unexpected request: ${url}`)
  }))
  vi.stubGlobal('EventSource', class {
    constructor() { this.close = vi.fn(); queueMicrotask(() => this.onopen?.()) }
    addEventListener() {}
  })
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('renders the support desk for a support agent', async () => {
  mockSupportDesk()
  render(<MemoryRouter initialEntries={['/support']}><App /></MemoryRouter>)
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Live conversations' })).toBeInTheDocument())
  expect(screen.getByRole('navigation', { name: 'Support desk' })).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Claim' })).toBeInTheDocument(), { timeout: 5000 })
})

it('redirects customers away from /support', async () => {
  mockSupportDesk({ id: 1, name: 'Ada Example', email: 'ada@example.test', role: 'CUSTOMER' })
  render(<MemoryRouter initialEntries={['/support']}><App /></MemoryRouter>)
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Live conversations' })).not.toBeInTheDocument())
})