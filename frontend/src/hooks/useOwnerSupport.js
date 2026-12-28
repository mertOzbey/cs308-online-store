import { useEffect, useRef, useState } from 'react'
import { getAccount } from '../api/auth.js'
import {
  establishSupportIdentity, listSupportConversations, createSupportConversation,
  getSupportMessages, openSupportEvents, closeSupportConversation,
  sendSupportMessage, downloadSupportAttachment, syncSupportCart,
} from '../api/support.js'

const emptyDraft = () => ({ body: '', file: null, clientMessageId: null })
const initialView = () => ({
  conversation: null, messages: [], connection: 'idle', unread: 0, error: '',
  cartError: '', draft: emptyDraft(), sending: false, progress: null, closing: false,
  downloading: false, sendFailed: false,
})
const accessLost = error => [401, 403, 404].includes(error?.status)
const cancelled = error => error?.name === 'AbortError'
const cartSnapshot = items => items.map(({ product, quantity }) => ({ product: { id: product.id }, quantity }))
const cartKey = items => JSON.stringify(items.map(item => [item.product.id, item.quantity]).sort((a, b) => a[0] - b[0]))

// A receipt can arrive ahead of another participant's SSE message. A maximum
// sequence cursor could skip that gap on reconnect; advance only contiguously.
export function supportCursor(messages) {
  let cursor = 0
  while (messages.has(cursor + 1)) cursor++
  return cursor
}

// The component is keyed by the current authenticated identity in App.
// No chat IDs, message drafts, files or credentials are persisted in browser storage.
export function useOwnerSupport(account, cartItems) {
  const [view, setView] = useState(initialView)
  const [attempt, setAttempt] = useState(0)
  const opened = useRef(false)
  const scopeRef = useRef(null)
  const startKey = useRef(null)
  const cartRef = useRef(cartSnapshot(cartItems))
  const accountId = account?.id ?? null

  useEffect(() => {
    cartRef.current = cartSnapshot(cartItems)
    scopeRef.current?.syncCart()
  }, [cartItems])

  useEffect(() => {
    if (!attempt) return
    const life = new AbortController()
    const scope = {
      conversation: null, messages: new Map(), draft: emptyDraft(), source: null,
      timer: null, retryCount: 0, recovering: false, initialized: false,
      send: null, download: null, cart: null, lastCartKey: null, closed: false,
      urls: new Map(),
    }
    scopeRef.current = scope
    const alive = () => !life.signal.aborted && scopeRef.current === scope
    const update = patch => { if (alive()) setView(current => ({ ...current, ...patch })) }
    const stopStream = () => {
      if (scope.timer !== null) clearTimeout(scope.timer)
      scope.timer = null
      const stream = scope.source
      scope.source = null
      stream?.close()
    }
    function releaseFiles() {
      scope.send?.abort()
      scope.send = null
      scope.download?.abort()
      scope.download = null
      for (const [url, timer] of scope.urls) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      scope.urls.clear()
      scope.draft = emptyDraft()
    }
    function dispose() {
      life.abort()
      stopStream()
      releaseFiles()
      scope.cart?.abort()
      scope.cart = null
      scope.messages.clear()
      scope.conversation = null
    }
    function invalidate(message = 'Support access changed. Check your session and try again.') {
      if (!alive()) return
      dispose()
      startKey.current = null
      setView({ ...initialView(), connection: 'error', error: message })
    }
    function fail(error, fallback) {
      if (!alive() || cancelled(error)) return
      if (accessLost(error)) invalidate()
      else update({ error: error?.message || fallback })
    }
    function assignConversation(conversation) {
      if (!alive() || !conversation) return
      if (scope.conversation?.id === conversation.id) {
        // Never regress from a state/sequence observed more recently on SSE.
        if (scope.conversation.status === 'closed' && conversation.status !== 'closed') return
        if (scope.conversation.updatedAt > conversation.updatedAt ||
            scope.conversation.lastSequence > conversation.lastSequence) return
      }
      scope.conversation = conversation
      update({ conversation })
      if (conversation.status === 'closed') {
        scope.closed = true
        releaseFiles()
        scope.cart?.abort()
        scope.cart = null
        update({ draft: scope.draft, sending: false, progress: null,
          closing: false, downloading: false, cartError: '', sendFailed: false })
      }
    }
    function accept(message, notify = true) {
      if (!alive() || !Number.isSafeInteger(message?.sequence) || message.sequence < 1) return
      const duplicate = scope.messages.has(message.sequence) || [...scope.messages.values()].some(item =>
        item.sender === message.sender && item.clientMessageId === message.clientMessageId)
      if (!duplicate) {
        scope.messages.set(message.sequence, message)
        const messages = [...scope.messages.values()].sort((a, b) => a.sequence - b.sequence)
        setView(current => ({
          ...current, messages,
          unread: current.unread + (notify && !opened.current && message.sender === 'agent' ? 1 : 0),
        }))
      }
      if (message.sender === 'owner' && scope.draft.clientMessageId === message.clientMessageId) {
        scope.draft = emptyDraft()
        update({ draft: scope.draft, error: '', sendFailed: false })
      }
    }
    async function verifyIdentity() {
      const user = await getAccount(life.signal)
      if (!alive()) return false
      if ((user?.id ?? null) !== accountId || (user && user.role !== 'CUSTOMER')) {
        invalidate('Your account changed. Refresh the page before starting support.')
        return false
      }
      const identity = await establishSupportIdentity({ signal: life.signal })
      if (!alive()) return false
      if (identity.kind !== (accountId === null ? 'GUEST' : 'CUSTOMER')) {
        invalidate('Your support identity changed. Refresh the page.')
        return false
      }
      return true
    }
    async function history(notify, signal = life.signal) {
      const id = scope.conversation.id
      let after = supportCursor(scope.messages)
      do {
        const page = await getSupportMessages(id, after, { signal })
        if (!alive() || signal.aborted) return
        assignConversation(page.conversation)
        for (const message of page.messages) accept(message, notify)
        if (!page.hasMore) break
        if (page.nextAfter <= after) throw new Error('Support history could not be loaded.')
        after = page.nextAfter
      } while (alive() && !signal.aborted)
    }
    function finishClosed() {
      stopStream()
      scope.closed = true
      releaseFiles()
      scope.cart?.abort()
      update({ connection: 'closed', closing: false, draft: scope.draft,
        sending: false, downloading: false, progress: null, sendFailed: false, cartError: '' })
    }
    function scheduleReconnect(delay) {
      if (!alive() || scope.closed) return
      stopStream()
      update({ connection: 'reconnecting' })
      if (navigator.onLine === false) return
      const timeout = delay ?? Math.min(30000, 1000 * 2 ** Math.min(scope.retryCount++, 5))
      scope.timer = setTimeout(() => { scope.timer = null; void recover() }, timeout)
    }
    function connect() {
      if (!alive() || scope.closed) return
      stopStream()
      const stream = openSupportEvents(scope.conversation.id, supportCursor(scope.messages))
      scope.source = stream
      const active = () => alive() && scope.source === stream
      stream.onopen = () => {
        if (!active()) return
        scope.retryCount = 0
        update({ connection: 'online' })
        scope.lastCartKey = null
        scope.syncCart()
      }
      stream.onmessage = event => {
        if (!active()) return
        try { accept(JSON.parse(event.data)) } catch { scheduleReconnect() }
      }
      stream.addEventListener('conversation', event => {
        if (!active()) return
        try { assignConversation(JSON.parse(event.data)) } catch { scheduleReconnect() }
      })
      stream.addEventListener('closed', () => { if (active()) finishClosed() })
      stream.addEventListener('authorization-ended', () => { if (active()) invalidate() })
      for (const eventName of ['reconnect', 'unavailable', 'shutdown']) {
        stream.addEventListener(eventName, () => { if (active()) scheduleReconnect() })
      }
      stream.onerror = () => {
        if (!active()) return
        if (scope.closed) {
          stopStream()
          // A closure DTO may precede remaining messages. Recover them by REST.
          void history(true).then(() => { if (alive()) finishClosed() }).catch(error => fail(error))
        } else scheduleReconnect()
      }
    }
    async function recover() {
      if (!alive() || scope.recovering || scope.closed) return
      scope.recovering = true
      update({ connection: 'reconnecting' })
      try {
        if (!await verifyIdentity()) return
        await history(true)
        if (!alive()) return
        if (scope.closed) finishClosed()
        else connect()
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) invalidate()
        else scheduleReconnect(error.status === 429 ? 60000 : undefined)
      } finally { scope.recovering = false }
    }
    async function initialize() {
      update({ connection: 'connecting' })
      try {
        if (!await verifyIdentity()) return
        let latest = null
        let after = 0
        do {
          const page = await listSupportConversations(after, { signal: life.signal })
          if (!alive()) return
          for (const item of page.conversations) {
            if (item.status !== 'closed' && (!latest || latest.id < item.id)) latest = item
          }
          if (!page.hasMore) break
          if (page.nextAfter <= after) throw new Error('Support conversations could not be loaded.')
          after = page.nextAfter
        } while (alive())
        if (!latest) {
          startKey.current ??= crypto.randomUUID()
          latest = await createSupportConversation(startKey.current, { signal: life.signal })
        }
        if (!alive()) return
        startKey.current = null
        assignConversation(latest)
        await history(false)
        if (!alive()) return
        scope.initialized = true
        if (scope.closed) finishClosed()
        else {
          connect()
          scope.syncCart()
        }
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) invalidate()
        else update({ connection: 'error', error: error.message || 'Support is unavailable. Please try again.' })
      }
    }
    scope.syncCart = async () => {
      if (!alive() || !scope.initialized || accountId === null || scope.closed || scope.cart) return
      // One write at a time; re-read the most recent snapshot after each response.
      const controller = new AbortController()
      scope.cart = controller
      try {
        while (alive() && !scope.closed && !controller.signal.aborted) {
          const items = cartRef.current
          const key = cartKey(items)
          if (key === scope.lastCartKey) break
          await syncSupportCart(scope.conversation.id, items, { signal: controller.signal })
          if (!alive() || controller.signal.aborted) return
          scope.lastCartKey = key
          update({ cartError: '' })
        }
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) invalidate()
        else update({ cartError: 'Your cart could not be shared with support. Try again.' })
      } finally {
        if (scope.cart === controller) scope.cart = null
      }
    }
    scope.edit = patch => {
      if (!alive() || scope.send || scope.closed) return
      scope.draft = { ...scope.draft, ...patch, clientMessageId: null }
      update({ draft: scope.draft, sendFailed: false, error: '' })
    }
    scope.sendDraft = async () => {
      if (!alive() || !scope.initialized || scope.send || scope.closed) return
      if (!scope.draft.body.trim() && !scope.draft.file) return
      const retry = Boolean(scope.draft.clientMessageId)
      scope.draft = { ...scope.draft, body: scope.draft.file && !scope.draft.body.trim() ? '' : scope.draft.body,
        clientMessageId: scope.draft.clientMessageId ?? crypto.randomUUID() }
      const draft = scope.draft
      const controller = new AbortController()
      scope.send = controller
      const current = () => alive() && scope.send === controller && !scope.closed
      update({ draft, sending: true, progress: null, error: '', sendFailed: false })
      try {
        if (retry) {
          // A previous acknowledgement may have been lost. Recover before
          // retrying, then use the exact same key, caption and file.
          await history(true, controller.signal)
          if (!current() || controller.signal.aborted || scope.draft.clientMessageId !== draft.clientMessageId) return
        }
        const receipt = await sendSupportMessage(scope.conversation.id, draft, {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => {
            if (current()) update({ progress: total ? Math.min(100, Math.round(100 * loaded / total)) : null })
          },
        })
        if (current() && !controller.signal.aborted) accept(receipt)
      } catch (error) {
        if (!current() || scope.draft.clientMessageId !== draft.clientMessageId) return
        if (accessLost(error)) invalidate()
        else if (error.code === 'CONVERSATION_CLOSED') {
          try { await history(true); if (alive() && scope.closed) finishClosed() } catch (failure) { fail(failure) }
        } else update({ error: cancelled(error) ? 'Send cancelled. Your draft is still available.' : error.message,
          sendFailed: true })
      } finally {
        if (scope.send === controller) {
          scope.send = null
          update({ sending: false, progress: null })
        }
      }
    }
    scope.cancel = () => {
      if (!scope.send) return
      scope.send.abort()
      update({ error: 'Send cancelled. Your draft is still available.', sendFailed: true })
    }
    scope.downloadFile = async attachment => {
      if (!alive() || scope.closed || scope.download) return
      const controller = new AbortController()
      scope.download = controller
      update({ downloading: true, error: '' })
      try {
        const blob = await downloadSupportAttachment(scope.conversation.id, attachment, { signal: controller.signal })
        if (!alive() || scope.closed || controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        const timer = setTimeout(() => {
          URL.revokeObjectURL(url)
          scope.urls.delete(url)
        }, 1000)
        scope.urls.set(url, timer)
        const link = document.createElement('a')
        link.href = url
        link.download = attachment.name
        link.rel = 'noopener'
        document.body.append(link)
        try { link.click() } finally { link.remove() }
      } catch (error) { fail(error, 'The attachment could not be downloaded.') }
      finally {
        if (scope.download === controller) scope.download = null
        update({ downloading: false })
      }
    }
    scope.closeChat = async () => {
      if (!alive() || scope.closed || scope.closing) return
      scope.closing = true
      update({ closing: true, error: '' })
      try {
        const conversation = await closeSupportConversation(scope.conversation.id, { signal: life.signal })
        if (!alive()) return
        assignConversation(conversation)
        await history(true)
        if (alive()) finishClosed()
      } catch (error) { fail(error, 'Unable to end the conversation.') }
      finally { scope.closing = false; update({ closing: false }) }
    }
    const offline = () => {
      if (!alive() || !scope.conversation || scope.closed) return
      stopStream()
      update({ connection: 'reconnecting' })
    }
    const online = () => { if (alive() && scope.initialized && !scope.closed && !scope.source) scheduleReconnect(0) }
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    setView(initialView())
    void initialize()
    return () => {
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
      dispose()
      if (scopeRef.current === scope) scopeRef.current = null
    }
  }, [attempt, accountId])

  function setOpened(value) {
    opened.current = value
    if (value) {
      setView(current => ({ ...current, unread: 0 }))
      if (!attempt) setAttempt(1)
    }
  }
  return {
    ...view, setOpened, restart: () => setAttempt(value => value + 1),
    edit: patch => scopeRef.current?.edit(patch), sendDraft: () => scopeRef.current?.sendDraft(),
    cancel: () => scopeRef.current?.cancel(), downloadFile: attachment => scopeRef.current?.downloadFile(attachment),
    closeChat: () => scopeRef.current?.closeChat(), syncCart: () => scopeRef.current?.syncCart(),
  }
}
