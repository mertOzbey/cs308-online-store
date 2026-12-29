import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  claimSupportConversation, downloadSupportAttachment, getSupportContext, listSupportQueue,
  sendSupportMessage, syncSupportCart,
} from './support.js'

const base = '/api/support/conversations/23'
const clientMessageId = 'fdbed375-befc-4eaf-819c-d24edb12ef66'
const attachment = {
  id: 'fd322f29-6efa-4d13-b726-9009bf3b5002', name: 'note.pdf', contentType: 'application/pdf', size: 3,
}
const file = new File(['abc'], attachment.name, { type: attachment.contentType })
let xhr

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('XMLHttpRequest', class {
    constructor() { xhr = this }
    open = vi.fn()
    upload = {}
    send(form) { this.form = form }
    abort() { this.onabort() }
    respond(status, data) {
      this.status = status
      this.response = data
      this.onload()
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

it('preserves the JSON text route, omits sender fields and checks the returned message key', async () => {
  const draft = { clientMessageId, body: 'Can you help?' }
  fetch.mockResolvedValueOnce(Response.json(draft)).mockResolvedValueOnce(Response.json({ clientMessageId: 'other' }))
  await expect(sendSupportMessage(23, { ...draft, sender: 'agent' })).resolves.toEqual(draft)
  expect(fetch).toHaveBeenCalledWith(base + '/messages', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  }))
  await expect(sendSupportMessage(23, draft)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
})

it('reports progress and resends the same key and file after a lost acknowledgement', async () => {
  const draft = { clientMessageId, file }
  const onProgress = vi.fn()
  const first = sendSupportMessage(23, draft, { onProgress })
  expect(xhr.open).toHaveBeenCalledWith('POST', base + '/messages')
  expect([...xhr.form.keys()]).toEqual(['clientMessageId', 'file'])
  expect(xhr.form.get('clientMessageId')).toBe(clientMessageId)
  expect(xhr.form.get('file')).toBe(file)
  xhr.upload.onprogress({ loaded: 20, total: 120, lengthComputable: true })
  expect(onProgress).toHaveBeenCalledWith({ loaded: 20, total: 120 })
  xhr.onerror()
  await expect(first).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' })

  const retry = sendSupportMessage(23, draft)
  expect(xhr.form.get('clientMessageId')).toBe(clientMessageId)
  expect(xhr.form.get('file')).toBe(file)
  const receipt = { sequence: 1, clientMessageId, body: '', attachment }
  xhr.respond(200, receipt)
  await expect(retry).resolves.toEqual(receipt)
})

it('sends a caption and exposes the server code on multipart errors', async () => {
  const result = sendSupportMessage(23, { clientMessageId, body: 'Document', file })
  expect(xhr.form.get('body')).toBe('Document')
  xhr.respond(409, { error: 'Closed.', code: 'CONVERSATION_CLOSED' })
  await expect(result).rejects.toMatchObject({ status: 409, code: 'CONVERSATION_CLOSED', message: 'Closed.' })
})

it('cancels an upload and rejects new calls through a stale signal', async () => {
  const controller = new AbortController()
  const send = () => sendSupportMessage(23, { clientMessageId, file }, { signal: controller.signal })
  const pending = send()
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await expect(send()).rejects.toMatchObject({ name: 'AbortError' })
})

it('downloads private bytes and rejects truncated or unauthorized responses', async () => {
  const headers = { 'Content-Type': attachment.contentType, 'Content-Disposition': 'attachment; filename="note.pdf"' }
  fetch.mockResolvedValueOnce(new Response('abc', { headers }))
    .mockResolvedValueOnce(new Response('ab', { headers }))
    .mockResolvedValueOnce(Response.json({ error: 'Sign in.', code: 'AUTHENTICATION_REQUIRED' }, { status: 401 }))
  const blob = await downloadSupportAttachment(23, attachment)
  expect(fetch).toHaveBeenCalledWith(base + '/attachments/' + attachment.id, expect.objectContaining({
    method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  }))
  expect(await blob.text()).toBe('abc')
  await expect(downloadSupportAttachment(23, attachment)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  await expect(downloadSupportAttachment(23, attachment)).rejects.toMatchObject({ status: 401, code: 'AUTHENTICATION_REQUIRED' })
})

it('syncs only IDs and quantities from useCart and explicitly clears an empty cart', async () => {
  fetch.mockResolvedValueOnce(Response.json({ source: 'customer-local' })).mockResolvedValueOnce(Response.json({ items: [] }))
  await syncSupportCart(23, [{ product: { id: 7, name: 'Local', price: 0 }, quantity: 2, owner: 3 }])
  await syncSupportCart(23, [])
  expect(fetch).toHaveBeenNthCalledWith(1, base + '/cart', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ items: [{ productId: 7, quantity: 2 }] }),
  }))
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ items: [] })
})

it('refreshes the assigned context with the caller signal and never reuses a stale response', async () => {
  const signal = new AbortController().signal
  const guest = { source: 'guest', customer: null }
  fetch.mockResolvedValueOnce(Response.json(guest))
    .mockResolvedValueOnce(Response.json({ code: 'SUPPORT_ROLE_REQUIRED' }, { status: 403 }))
  await expect(getSupportContext(23, { signal })).resolves.toEqual(guest)
  expect(fetch).toHaveBeenCalledWith(base + '/context', expect.objectContaining({
    method: 'GET', credentials: 'same-origin', cache: 'no-store', signal,
  }))
  await expect(getSupportContext(23)).rejects.toMatchObject({ status: 403, code: 'SUPPORT_ROLE_REQUIRED' })
})

it('uses cookie-backed owner lifecycle routes and the sequence cursor without identity fields', async () => {
  const { establishSupportIdentity, listSupportConversations, createSupportConversation,
    getSupportMessages, closeSupportConversation, openSupportEvents } = await import('./support.js')
  fetch.mockImplementation(async () => Response.json({}))
  vi.stubGlobal('EventSource', class {
    constructor(url) { this.url = url }
  })
  await establishSupportIdentity()
  await listSupportConversations(10)
  await createSupportConversation(clientMessageId)
  await getSupportMessages(23, 7)
  await closeSupportConversation(23)
  const requestPaths = fetch.mock.calls.map(([url]) => url)
  expect(requestPaths).toEqual([
    '/api/support/identity', '/api/support/conversations?after=10&limit=100',
    '/api/support/conversations', base + '/messages?after=7&limit=100', base + '/close',
  ])
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ clientConversationId: clientMessageId })
  expect(openSupportEvents(23, 7).url).toBe(base + '/events?after=7')
})

it('lists the waiting queue and claims a conversation without extra fields', async () => {
  fetch.mockResolvedValueOnce(Response.json({ conversations: [{ id: 5, status: 'waiting' }], nextAfter: 5, hasMore: false }))
  await expect(listSupportQueue()).resolves.toMatchObject({ conversations: [{ id: 5, status: 'waiting' }] })
  fetch.mockResolvedValueOnce(Response.json({ id: 5, status: 'claimed', lastSequence: 0 }))
  await expect(claimSupportConversation(5)).resolves.toMatchObject({ id: 5, status: 'claimed' })
  expect(fetch).toHaveBeenLastCalledWith('/api/support/conversations/5/claim', expect.objectContaining({
    method: 'POST', body: '{}', credentials: 'same-origin',
  }))
})
