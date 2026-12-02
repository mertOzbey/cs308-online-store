// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  cleanup, fireEvent, render, screen, within, waitFor,
} from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import AdminModerationPage from './AdminModerationPage.jsx'

const comments = [
  {
    id: 1,
    text: 'Excellent lipstick.',
    status: 'pending',
    product: { id: 10, name: 'Velvet Lipstick' },
  },
  {
    id: 2,
    text: 'Not what I expected.',
    status: 'pending',
    product: { id: 20, name: 'Glow Blush' },
  },
]

function reply(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function mockQueue() {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(reply(comments))

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('lists pending comments with product names', async () => {
  const fetchMock = mockQueue()
  render(<AdminModerationPage />)

  expect(await screen.findByText('Velvet Lipstick'))
    .toBeInTheDocument()
  expect(screen.getByText('Excellent lipstick.'))
    .toBeInTheDocument()
  expect(screen.getByText('Glow Blush'))
    .toBeInTheDocument()
  expect(screen.getByText('Not what I expected.'))
    .toBeInTheDocument()

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/moderation/comments',
    expect.objectContaining({
      method: 'GET',
      credentials: 'same-origin',
    })
  )
})

it('approves one comment and rejects another', async () => {
  const fetchMock = mockQueue()
  fetchMock.mockResolvedValueOnce(
    reply({ ...comments[0], status: 'approved' })
  )
  fetchMock.mockResolvedValueOnce(
    reply({ ...comments[1], status: 'rejected' })
  )

  render(<AdminModerationPage />)

  const rows = await screen.findAllByRole('listitem')

  fireEvent.click(
    within(rows[0]).getByRole('button', { name: 'Approve' })
  )

  await waitFor(() => {
    expect(screen.queryByText('Excellent lipstick.'))
      .not.toBeInTheDocument()
  })

  fireEvent.click(
    within(rows[1]).getByRole('button', { name: 'Reject' })
  )

  expect(await screen.findByText('No pending comments.'))
    .toBeInTheDocument()

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/moderation/comments/1/approve',
    expect.objectContaining({ method: 'POST' })
  )

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/moderation/comments/2/reject',
    expect.objectContaining({ method: 'POST' })
  )
})

it('keeps the comment and displays the API error', async () => {
  const fetchMock = mockQueue()
  fetchMock.mockResolvedValueOnce(
    reply({ error: 'Comment is already approved.' }, 409)
  )

  render(<AdminModerationPage />)

  const buttons = await screen.findAllByRole(
    'button', { name: 'Approve' }
  )

  fireEvent.click(buttons[0])

  expect(await screen.findByRole('alert'))
    .toHaveTextContent('Comment is already approved.')

  expect(screen.getByText('Excellent lipstick.'))
    .toBeInTheDocument()
  expect(buttons[0]).toBeEnabled()
})

it('prevents duplicate decisions while a request is pending', async () => {
  const fetchMock = mockQueue()
  let finish

  fetchMock.mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve })
  )

  render(<AdminModerationPage />)

  const rows = await screen.findAllByRole('listitem')
  const approve = within(rows[0]).getByRole(
    'button', { name: 'Approve' }
  )
  const reject = within(rows[0]).getByRole(
    'button', { name: 'Reject' }
  )

  fireEvent.click(approve)

  expect(approve).toBeDisabled()
  expect(reject).toBeDisabled()

  fireEvent.click(approve)
  fireEvent.click(reject)

  expect(fetchMock).toHaveBeenCalledTimes(2)

  finish(reply({ ...comments[0], status: 'approved' }))

  await waitFor(() => {
    expect(screen.queryByText('Excellent lipstick.'))
      .not.toBeInTheDocument()
  })
})

it('displays an authorization error from the server', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    reply({ error: 'Forbidden.' }, 403)
  ))

  render(<AdminModerationPage />)

  expect(await screen.findByRole('alert'))
    .toHaveTextContent('Forbidden.')
  expect(screen.queryByRole('button', { name: 'Approve' }))
    .not.toBeInTheDocument()
})

it('allows the manager to retry loading the queue', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(
      reply({ error: 'Service unavailable.' }, 503)
    )
    .mockResolvedValueOnce(reply(comments))

  vi.stubGlobal('fetch', fetchMock)

  render(<AdminModerationPage />)

  expect(await screen.findByRole('alert'))
    .toHaveTextContent('Service unavailable.')

  fireEvent.click(
    screen.getByRole('button', { name: 'Try again' })
  )

  expect(await screen.findByText('Excellent lipstick.'))
    .toBeInTheDocument()
})
