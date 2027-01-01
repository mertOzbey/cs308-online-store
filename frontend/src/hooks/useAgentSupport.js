import { useEffect, useRef, useState } from 'react'
import { getAccount } from '../api/auth.js'
import {
  establishSupportIdentity, listSupportQueue, listSupportConversations, claimSupportConversation,
  getSupportMessages, getSupportContext, openSupportEvents, openSupportQueueEvents,
  sendSupportMessage, downloadSupportAttachment, closeSupportConversation,
} from '../api/support.js'
import { supportCursor } from './useOwnerSupport.js'

const emptyDraft = () => ({ body: '', file: null, clientMessageId: null })
const chatView = () => ({
  conversation: null, messages: [], context: null, contextError: '',
  draft: emptyDraft(), sending: false, progress: null, sendFailed: false,
  downloading: false, closing: false, connection: 'idle', error: '',
})
const accessLost = error => [401, 403, 404].includes(error?.status)
const cancelled = error => error?.name === 'AbortError'

async function loadPage(fetchPage) {
  let rows = []
  let after = 0
  do {
    const page = await fetchPage(after)
    rows = rows.concat(page.conversations)
    if (!page.hasMore) break
    if (page.nextAfter <= after) throw new Error('Support list could not be loaded.')
    after = page.nextAfter
  } while (true)
  return rows.sort((a, b) => a.id - b.id)
}

export function formatWaitDuration(createdAt, now = Date.now()) {
  const started = Date.parse(createdAt)
  if (Number.isNaN(started)) return '—'
  const minutes = Math.max(0, Math.floor((now - started) / 60000))
  if (minutes < 1) return 'under 1 min'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder ? `${hours} h ${remainder} min` : `${hours} h`
}

export function unreadCount(conversation, messages, lastSeenSequence) {
  if (!conversation || conversation.status === 'closed') return 0
  return messages.filter(message =>
    message.sender === 'owner' && message.sequence > lastSeenSequence).length
}

export function useAgentSupport(account) {
  const accountId = account?.id ?? null
  const [attempt, setAttempt] = useState(0)
  const [lists, setLists] = useState({ waiting: [], assigned: [], queueConnection: 'idle', error: '' })
  const [selectedId, setSelectedId] = useState(null)
  const [chat, setChat] = useState(chatView)
  const [seen, setSeen] = useState({})
  const queueRef = useRef(null)
  const chatRef = useRef(null)

  useEffect(() => {
    if (!accountId || account?.role !== 'SUPPORT_AGENT') return
    const life = new AbortController()
    const scope = { source: null, timer: null, retry: 0 }
    queueRef.current = scope
    const alive = () => !life.signal.aborted && queueRef.current === scope
    const update = patch => { if (alive()) setLists(current => ({ ...current, ...patch })) }
    const verify = async () => {
      const user = await getAccount(life.signal)
      if (!alive()) return false
      if (user?.id !== accountId || user?.role !== 'SUPPORT_AGENT') {
        deny()
        return false
      }
      const identity = await establishSupportIdentity({ signal: life.signal })
      if (!alive()) return false
      if (identity.kind !== 'SUPPORT_AGENT') {
        deny()
        return false
      }
      return true
    }
    const refresh = async () => {
      const [waiting, assigned] = await Promise.all([
        loadPage(after => listSupportQueue(after, { signal: life.signal })),
        loadPage(after => listSupportConversations(after, { signal: life.signal })),
      ])
      if (!alive()) return
      update({ waiting, assigned, error: '' })
    }
    const stop = () => {
      if (scope.timer !== null) clearTimeout(scope.timer)
      scope.timer = null
      scope.source?.close()
      scope.source = null
    }
    const deny = () => {
      if (!alive()) return
      update({ waiting: [], assigned: [], error: 'Support access ended. Sign in again.', queueConnection: 'error' })
      chatRef.current?.deny?.()
      setSelectedId(null)
      setChat(chatView())
      setSeen({})
      life.abort()
      stop()
    }
    const schedule = delay => {
      if (!alive()) return
      stop()
      update({ queueConnection: 'reconnecting' })
      scope.timer = setTimeout(() => { scope.timer = null; void connect() }, delay ?? Math.min(30000, 1000 * 2 ** Math.min(scope.retry++, 5)))
    }
    const connect = async () => {
      if (!alive()) return
      try {
        if (!await verify()) return
        await refresh()
        if (!alive()) return
        stop()
        const stream = openSupportQueueEvents()
        scope.source = stream
        scope.retry = 0
        stream.onopen = () => { if (alive() && scope.source === stream) update({ queueConnection: 'online' }) }
        stream.onmessage = () => { if (alive()) void refresh().catch(() => schedule()) }
        stream.addEventListener('queue', () => { if (alive()) void refresh().catch(() => schedule()) })
        stream.addEventListener('authorization-ended', deny)
        for (const name of ['reconnect', 'unavailable', 'shutdown']) stream.addEventListener(name, () => schedule())
        stream.onerror = () => { if (alive() && scope.source === stream) schedule() }
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) deny()
        else schedule()
      }
    }
    update({ queueConnection: 'connecting', error: '' })
    void connect()
    return () => {
      life.abort()
      stop()
      if (queueRef.current === scope) queueRef.current = null
    }
  }, [accountId, account?.role, attempt])

  useEffect(() => {
    if (!selectedId || !accountId || account?.role !== 'SUPPORT_AGENT') {
      setChat(chatView())
      return
    }
    const life = new AbortController()
    const scope = {
      conversation: null, messages: new Map(), draft: emptyDraft(), source: null, timer: null,
      retry: 0, send: null, download: null, urls: new Map(), context: null, closed: false,
      contextRequest: null, contextPending: false, contextTimer: null,
    }
    chatRef.current = scope
    const alive = () => !life.signal.aborted && chatRef.current === scope
    const patch = value => { if (alive()) setChat(current => ({ ...current, ...value })) }
    const stop = () => {
      if (scope.timer !== null) clearTimeout(scope.timer)
      scope.timer = null
      scope.source?.close()
      scope.source = null
    }
    const release = () => {
      scope.send?.abort()
      scope.send = null
      scope.download?.abort()
      scope.download = null
      clearInterval(scope.contextTimer)
      scope.contextTimer = null
      scope.contextRequest?.abort()
      scope.contextRequest = null
      scope.contextPending = false
      for (const [url, timer] of scope.urls) { clearTimeout(timer); URL.revokeObjectURL(url) }
      scope.urls.clear()
      scope.draft = emptyDraft()
    }
    const dispose = () => {
      life.abort()
      stop()
      release()
      scope.messages.clear()
      scope.conversation = null
    }
    const deny = () => {
      if (!alive()) return
      setChat({ ...chatView(), connection: 'unauthorized', error: 'Support access ended. Sign in again.' })
      dispose()
    }
    scope.deny = deny
    const assign = conversation => {
      if (!alive() || !conversation) return
      if (scope.conversation?.id === conversation.id) {
        if (scope.conversation.status === 'closed' && conversation.status !== 'closed') return
        if (scope.conversation.updatedAt > conversation.updatedAt ||
            scope.conversation.lastSequence > conversation.lastSequence) return
      }
      scope.conversation = conversation
      patch({ conversation })
      if (conversation.status === 'closed') {
        scope.closed = true
        release()
        patch({ draft: scope.draft, sending: false, progress: null, closing: false, downloading: false, sendFailed: false })
      }
    }
    const accept = message => {
      if (!alive() || !Number.isSafeInteger(message?.sequence)) return
      if (scope.messages.has(message.sequence)) return
      scope.messages.set(message.sequence, message)
      patch({ messages: [...scope.messages.values()].sort((a, b) => a.sequence - b.sequence) })
      if (message.sender === 'agent' && scope.draft.clientMessageId === message.clientMessageId) {
        scope.draft = emptyDraft()
        patch({ draft: scope.draft, sendFailed: false, error: '' })
      }
    }
    const history = async () => {
      let after = supportCursor(scope.messages)
      do {
        const page = await getSupportMessages(selectedId, after, { signal: life.signal })
        if (!alive()) return
        assign(page.conversation)
        for (const message of page.messages) accept(message)
        if (!page.hasMore) break
        if (page.nextAfter <= after) throw new Error('Support history could not be loaded.')
        after = page.nextAfter
      } while (alive())
    }
    const loadContext = async () => {
      if (!alive() || scope.closed) return
      if (scope.contextRequest) { scope.contextPending = true; return }
      const controller = new AbortController()
      scope.contextRequest = controller
      try {
        const context = await getSupportContext(selectedId, { signal: controller.signal })
        if (alive() && scope.contextRequest === controller) patch({ context, contextError: '' })
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) deny()
        else patch({ context: null, contextError: error.message || 'Customer context is unavailable.' })
      } finally {
        if (scope.contextRequest === controller) {
          scope.contextRequest = null
          if (scope.contextPending && alive() && !scope.closed) {
            scope.contextPending = false
            void loadContext()
          }
        }
      }
    }
    scope.refreshContext = loadContext
    const schedule = delay => {
      if (!alive() || scope.closed) return
      stop()
      patch({ connection: 'reconnecting' })
      scope.timer = setTimeout(() => { scope.timer = null; void recover() }, delay ?? Math.min(30000, 1000 * 2 ** scope.retry++))
    }
    const connect = () => {
      if (!alive() || scope.closed) return
      stop()
      const stream = openSupportEvents(selectedId, supportCursor(scope.messages))
      scope.source = stream
      stream.onopen = () => { if (alive() && scope.source === stream) patch({ connection: 'online' }) }
      stream.onmessage = event => { try { accept(JSON.parse(event.data)) } catch { schedule() } }
      stream.addEventListener('conversation', event => {
        if (!alive() || scope.source !== stream) return
        try { assign(JSON.parse(event.data)); void loadContext() } catch { schedule() }
      })
      stream.addEventListener('closed', () => {
        if (!alive()) return
        scope.closed = true
        stop()
        release()
        patch({ connection: 'closed', closing: false })
      })
      stream.addEventListener('authorization-ended', deny)
      for (const name of ['reconnect', 'unavailable', 'shutdown']) stream.addEventListener(name, () => schedule())
      stream.onerror = () => schedule()
    }
    const recover = async () => {
      try {
        await history()
        if (!alive()) return
        if (scope.closed) patch({ connection: 'closed' })
        else connect()
      } catch (error) {
        if (!alive() || cancelled(error)) return
        if (accessLost(error)) deny()
        else schedule(error.status === 429 ? 60000 : undefined)
      }
    }
    scope.edit = value => {
      if (!alive() || scope.send || scope.closed) return
      scope.draft = { ...scope.draft, ...value, clientMessageId: null }
      patch({ draft: scope.draft, sendFailed: false, error: '' })
    }
    scope.sendDraft = async () => {
      if (!alive() || scope.send || scope.closed) return
      if (!scope.draft.body.trim() && !scope.draft.file) return
      scope.draft = { ...scope.draft, body: scope.draft.file && !scope.draft.body.trim() ? '' : scope.draft.body,
        clientMessageId: scope.draft.clientMessageId ?? crypto.randomUUID() }
      const draft = scope.draft
      const controller = new AbortController()
      scope.send = controller
      patch({ draft, sending: true, progress: null, error: '', sendFailed: false })
      try {
        if (draft.clientMessageId) await history()
        const receipt = await sendSupportMessage(selectedId, draft, {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => patch({ progress: total ? Math.min(100, Math.round(100 * loaded / total)) : null }),
        })
        if (alive() && scope.send === controller) accept(receipt)
      } catch (error) {
        if (!alive() || scope.send !== controller) return
        if (accessLost(error)) deny()
        else patch({ error: cancelled(error) ? 'Send cancelled. Your draft is still available.' : error.message, sendFailed: true })
      } finally {
        if (scope.send === controller) {
          scope.send = null
          patch({ sending: false, progress: null })
        }
      }
    }
    scope.cancel = () => {
      scope.send?.abort()
      patch({ error: 'Send cancelled. Your draft is still available.', sendFailed: true })
    }
    scope.downloadFile = async attachment => {
      if (!alive() || scope.closed || scope.download) return
      const controller = new AbortController()
      scope.download = controller
      patch({ downloading: true, error: '' })
      try {
        const blob = await downloadSupportAttachment(selectedId, attachment, { signal: controller.signal })
        if (!alive() || controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        const timer = setTimeout(() => { URL.revokeObjectURL(url); scope.urls.delete(url) }, 1000)
        scope.urls.set(url, timer)
        const link = document.createElement('a')
        link.href = url
        link.download = attachment.name
        document.body.append(link)
        try { link.click() } finally { link.remove() }
      } catch (error) {
        if (alive() && !cancelled(error)) {
          if (accessLost(error)) deny()
          else patch({ error: error.message || 'The attachment could not be downloaded.' })
        }
      } finally {
        if (scope.download === controller) {
          scope.download = null
          patch({ downloading: false })
        }
      }
    }
    scope.close = async () => {
      if (!alive() || scope.closed) return
      patch({ closing: true, error: '' })
      try {
        assign(await closeSupportConversation(selectedId, { signal: life.signal }))
        await history()
        scope.closed = true
        stop()
        release()
        patch({ connection: 'closed', closing: false })
      } catch (error) {
        if (alive() && !cancelled(error)) patch({ error: error.message || 'Unable to close the conversation.', closing: false })
      }
    }
    setChat(chatView())
    patch({ connection: 'connecting' })
    void history().then(() => {
      if (!alive()) return
      setSeen(current => ({ ...current, [selectedId]: supportCursor(scope.messages) }))
      void loadContext()
      if (!scope.closed) scope.contextTimer = setInterval(() => { void loadContext() }, 10000)
      if (scope.closed) patch({ connection: 'closed' })
      else connect()
    }).catch(error => {
      if (!alive() || cancelled(error)) return
      if (accessLost(error)) deny()
      else patch({ connection: 'error', error: error.message || 'Conversation could not be loaded.' })
    })
    return () => {
      dispose()
      if (chatRef.current === scope) chatRef.current = null
    }
  }, [selectedId, accountId, account?.role])

  async function claimConversation(id) {
    try {
      const conversation = await claimSupportConversation(id)
      setLists(current => ({
        ...current,
        waiting: current.waiting.filter(item => item.id !== id),
        assigned: [...current.assigned.filter(item => item.id !== id), conversation].sort((a, b) => a.id - b.id),
        error: '',
      }))
      setSelectedId(id)
      return true
    } catch (error) {
      if (error.code === 'CLAIM_CONFLICT') {
        setAttempt(value => value + 1)
        setLists(current => ({ ...current, error: 'Another agent claimed this conversation. The queue was refreshed.' }))
        return false
      }
      setLists(current => ({ ...current, error: error.message || 'Unable to claim this conversation.' }))
      return false
    }
  }

  function selectConversation(id) {
    if (id === selectedId) return
    setSelectedId(id)
    setChat(chatView())
  }

  return {
    ...lists,
    chat,
    selectedId,
    seen,
    refreshLists: () => setAttempt(value => value + 1),
    claimConversation,
    selectConversation,
    clearSelection: () => setSelectedId(null),
    editDraft: patch => chatRef.current?.edit(patch),
    sendDraft: () => chatRef.current?.sendDraft(),
    cancelSend: () => chatRef.current?.cancel(),
    downloadFile: attachment => chatRef.current?.downloadFile(attachment),
    refreshContext: () => chatRef.current?.refreshContext?.(),
    closeConversation: () => chatRef.current?.close(),
  }
}
