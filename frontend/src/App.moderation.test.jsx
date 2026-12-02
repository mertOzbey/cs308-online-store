// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import App from './App.jsx'

const manager = {
  id: 9,
  name: 'Pat Manager',
  email: 'pat@example.test',
  role: 'PRODUCT_MANAGER',
}

const customer = {
  id: 1,
  name: 'Ada Example',
  email: 'ada@example.test',
  role: 'CUSTOMER',
}

function reply(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function mockApi(user) {
  const fetchMock = vi.fn(async (url) => {
    if (url === '/api/auth/me') {
      return user
        ? reply({ user })
        : reply({}, 401)
    }

    if (url === '/api/moderation/comments') {
      return reply([])
    }

    if (url === '/api/categories' || url.startsWith('/api/categories?')) {
      return reply([])
    }

    if (url === '/api/auth/logout') {
      return reply(null, 204)
    }

    throw new Error(`Unexpected request: ${url}`)
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function openPage(path = '/admin/moderation') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows the moderation nav and page for product managers', async () => {
  mockApi(manager)
  openPage()

  expect(
    await screen.findByRole('heading', { name: 'Comment moderation' })
  ).toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: 'Comment moderation' })
  ).toBeInTheDocument()
})

it('hides moderation controls from customers', async () => {
  mockApi(customer)
  openPage('/')

  expect(
    await screen.findByText(customer.name)
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'Comment moderation' })
  ).not.toBeInTheDocument()
})

it('redirects customers away from the admin moderation route', async () => {
  mockApi(customer)
  openPage('/admin/moderation')

  expect(
    await screen.findByRole('heading', {
      name: 'Beauty, curated for your everyday ritual.',
    })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('heading', { name: 'Comment moderation' })
  ).not.toBeInTheDocument()
})
