// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SupportWidget from './SupportWidget.jsx'
import { validateSupportFile } from './SupportComposer.jsx'
import { supportCursor } from '../../hooks/useOwnerSupport.js'
import * as api from '../../api/support.js'
import { getAccount } from '../../api/auth.js'

vi.mock('../../api/auth.js', () => ({ getAccount: vi.fn() }))
vi.mock('../../api/support.js', () => ({
  establishSupportIdentity: vi.fn(), listSupportConversations: vi.fn(),
  createSupportConversation: vi.fn(), getSupportMessages: vi.fn(),
  openSupportEvents: vi.fn(), closeSupportConversation: vi.fn(), sendSupportMessage: vi.fn(),
  downloadSupportAttachment: vi.fn(), syncSupportCart: vi.fn(),
}))

const account = { id: 8, role: 'CUSTOMER' }
const conversation = { id: 1, status: 'waiting', lastSequence: 0, updatedAt: '2026-12-01T00:00:00.000Z' }
const message = (sequence, body, sender = 'agent', key = 'key-' + sequence) =>
  ({ sequence, body, sender, clientMessageId: key, createdAt: '2026-12-01T00:00:00.000Z' })
const page = (messages = [], chat = conversation) => ({ conversation: chat, messages, hasMore: false })
const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
class Stream {
  listeners = new Map()
  close = vi.fn()
  addEventListener(name, fn) { this.listeners.set(name, fn) }
  emit(name, data) {
    const fn = name === 'message' ? this.onmessage : this.listeners.get(name)
    fn?.({ data: JSON.stringify(data) })
  }
}
let streams
let session
beforeEach(() => {
  vi.resetAllMocks()
  streams = []
  session = null
  getAccount.mockImplementation(async () => session)
  api.establishSupportIdentity.mockImplementation(async () => ({ kind: session ? 'CUSTOMER' : 'GUEST' }))
  api.listSupportConversations.mockResolvedValue({ conversations: [], hasMore: false })
  api.createSupportConversation.mockResolvedValue(conversation)
  api.getSupportMessages.mockResolvedValue(page())
  api.syncSupportCart.mockResolvedValue({})
  api.openSupportEvents.mockImplementation(() => { const stream = new Stream(); streams.push(stream); return stream })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

const launcher = () => screen.getByRole('button', { name: /Live support/ })
async function open() {
  fireEvent.click(launcher())
  await waitFor(() => expect(streams.length).toBeGreaterThan(0))
  act(() => streams.at(-1).onopen())
  await screen.findByText(/Waiting for a support representative/)
}

it('lazily creates guest identity; keeps chat alive while minimized and deduplicates unread replies', async () => {
  render(<SupportWidget account={null} cartItems={[]} />)
  expect(api.establishSupportIdentity).not.toHaveBeenCalled()
  await open()
  expect(api.createSupportConversation).toHaveBeenCalledTimes(1)
  expect(api.syncSupportCart).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Minimize support' })).toHaveFocus()
  act(() => streams[0].emit('conversation', { ...conversation, status: 'claimed', lastSequence: 1 }))
  expect(screen.getByText(/representative has joined/)).toBeVisible()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Minimize support' }), { key: 'Escape' })
  expect(launcher()).toHaveFocus()
  act(() => {
    streams[0].emit('message', message(1, '<script>not HTML</script>'))
    streams[0].emit('message', message(1, '<script>not HTML</script>'))
  })
  expect(launcher()).toHaveAccessibleName(/1 unread messages/)
  fireEvent.click(launcher())
  expect(screen.getAllByText('<script>not HTML</script>')).toHaveLength(1)
  expect(screen.getByRole('log').querySelector('script')).toBeNull()
  expect(api.createSupportConversation).toHaveBeenCalledTimes(1)
})

it('resumes the newest existing conversation and uses a contiguous history cursor', async () => {
  api.listSupportConversations.mockResolvedValue({
    conversations: [{ ...conversation, id: 1, status: 'closed' }, { ...conversation, id: 3 }], hasMore: false,
  })
  api.getSupportMessages.mockResolvedValue(page([message(1, 'Saved'), message(2, 'Reply')], { ...conversation, id: 3, lastSequence: 2 }))
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  expect(api.createSupportConversation).not.toHaveBeenCalled()
  expect(api.openSupportEvents).toHaveBeenCalledWith(3, 2)
  expect(screen.getByText('Saved')).toBeVisible()
  expect(supportCursor(new Map([[1, message(1, 'a')], [3, message(3, 'c')]]))).toBe(1)
})

it('retains the exact file-only draft and message key on failure and retry', async () => {
  api.sendSupportMessage.mockRejectedValueOnce(new Error('Network unavailable')).mockImplementationOnce(async (_id, draft) =>
    ({ ...message(1, '', 'owner', draft.clientMessageId), attachment: { id: 'a', name: 'file.pdf', size: 3, contentType: 'application/pdf' } }))
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  const file = new File(['abc'], 'file.pdf', { type: 'application/pdf' })
  fireEvent.change(screen.getByLabelText('Select support attachment'), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await screen.findByText('Network unavailable')
  expect(screen.getByText('file.pdf', { exact: false })).toBeVisible()
  const previousDraft = api.sendSupportMessage.mock.calls[0][1]
  expect(previousDraft.file).toBe(file)
  expect(previousDraft.body).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Retry send' }))
  await screen.findByRole('button', { name: 'Download file.pdf' })
  expect(api.sendSupportMessage.mock.calls[1][1]).toEqual(previousDraft)
  expect(api.getSupportMessages).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: 'Remove attachment' })).not.toBeInTheDocument()
})

it('reports upload progress and keeps a cancelled attachment draft', async () => {
  api.sendSupportMessage.mockImplementation((_id, _draft, { signal, onProgress }) => {
    onProgress({ loaded: 1, total: 2 })
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError'))))
  })
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  fireEvent.change(screen.getByLabelText('Select support attachment'), {
    target: { files: [new File(['abc'], 'note.pdf', { type: 'application/pdf' })] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByRole('progressbar')).toHaveValue(50)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel send' }))
  await screen.findByRole('button', { name: 'Retry send' })
  expect(screen.getByText(/Send cancelled/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Remove attachment' })).toBeVisible()
})

it('serializes customer cart snapshots and sends an explicit empty cart', async () => {
  session = account
  const pending = deferred()
  api.syncSupportCart.mockReturnValueOnce(pending.promise)
  const items = [{ product: { id: 7, name: 'Do not send', price: 42 }, quantity: 2 }]
  const view = render(<SupportWidget account={account} cartItems={items} />)
  await open()
  await waitFor(() => expect(api.syncSupportCart).toHaveBeenCalledTimes(1))
  expect(api.syncSupportCart.mock.calls[0][1]).toEqual([{ product: { id: 7 }, quantity: 2 }])
  view.rerender(<SupportWidget account={account} cartItems={[]} />)
  expect(api.syncSupportCart).toHaveBeenCalledTimes(1)
  await act(async () => pending.resolve({}))
  await waitFor(() => expect(api.syncSupportCart).toHaveBeenCalledTimes(2))
  expect(api.syncSupportCart.mock.calls[1][1]).toEqual([])
})

it('aborts a pending send on account remount and never displays its late receipt', async () => {
  const pending = deferred()
  api.sendSupportMessage.mockReturnValueOnce(pending.promise)
  const view = render(<SupportWidget key="guest" account={null} cartItems={[]} />)
  await open()
  fireEvent.change(screen.getByRole('textbox', { name: 'Message to support' }), { target: { value: 'Private guest draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => expect(api.sendSupportMessage).toHaveBeenCalledTimes(1))
  const signal = api.sendSupportMessage.mock.calls[0][2].signal
  session = account
  view.rerender(<SupportWidget key="8" account={account} cartItems={[]} />)
  expect(signal.aborted).toBe(true)
  expect(streams[0].close).toHaveBeenCalled()
  await act(async () => pending.resolve(message(1, 'Private guest draft', 'owner')))
  await open()
  expect(screen.queryByText('Private guest draft')).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message to support' })).toHaveValue('')
})

it('clears messages, pending drafts and subscriptions on authorization loss', async () => {
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  act(() => streams[0].emit('message', message(1, 'Private reply')))
  fireEvent.change(screen.getByRole('textbox', { name: 'Message to support' }), { target: { value: 'Private draft' } })
  act(() => streams[0].emit('authorization-ended', {}))
  expect(streams[0].close).toHaveBeenCalled()
  expect(screen.queryByText('Private reply')).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Message to support' })).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Support access changed')
})

it('does not open a conversation using a different account cookie', async () => {
  session = { ...account, id: 9 }
  render(<SupportWidget account={account} cartItems={[]} />)
  fireEvent.click(launcher())
  expect(await screen.findByRole('alert')).toHaveTextContent('Your account changed')
  expect(api.establishSupportIdentity).not.toHaveBeenCalled()
  expect(api.createSupportConversation).not.toHaveBeenCalled()
})

it('reconnects from the last contiguous message and recovers missing replies', async () => {
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  act(() => streams[0].emit('message', message(2, 'Second')))
  api.getSupportMessages.mockResolvedValueOnce(page([message(1, 'First'), message(2, 'Second')]))
  act(() => streams[0].emit('reconnect', {}))
  expect(screen.getByText(/Connection lost/)).toBeVisible()
  await waitFor(() => expect(api.openSupportEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
  expect(api.getSupportMessages.mock.calls.at(-1)[1]).toBe(0)
  expect(api.openSupportEvents.mock.calls.at(-1)).toEqual([1, 2])
  const log = screen.getByRole('log')
  expect(within(log).getAllByRole('article').map(item => item.textContent)).toEqual([
    expect.stringContaining('First'), expect.stringContaining('Second'),
  ])
})

it('prevents downloads and more messages after closing; supports a fresh conversation', async () => {
  const closed = { ...conversation, status: 'closed' }
  api.closeSupportConversation.mockResolvedValue(closed)
  api.getSupportMessages.mockResolvedValueOnce(page()).mockResolvedValueOnce(page([], closed))
  render(<SupportWidget account={null} cartItems={[]} />)
  await open()
  act(() => streams[0].emit('message', { ...message(1, ''), attachment: { id: 'x', name: 'note.pdf', size: 4 } }))
  fireEvent.click(screen.getByRole('button', { name: 'End conversation' }))
  await screen.findByText('Conversation ended.')
  expect(screen.getByRole('button', { name: 'Download note.pdf' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Start new conversation' }))
  await waitFor(() => expect(api.createSupportConversation).toHaveBeenCalledTimes(2))
})

it('validates the file type and size before upload', () => {
  expect(validateSupportFile(new File(['x'], 'picture.jpg', { type: 'image/jpeg' }))).toBe('')
  expect(validateSupportFile(new File(['x'], 'attack.exe', { type: 'application/pdf' }))).toMatch(/Choose a PDF/)
  expect(validateSupportFile(new File([], 'empty.pdf', { type: 'application/pdf' }))).toMatch(/nonempty/)
  expect(validateSupportFile(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.mp4', { type: 'video/mp4' }))).toMatch(/5 MB/)
})
