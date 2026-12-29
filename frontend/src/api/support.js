// Keep drafts in memory. Reuse the caller's clientMessageId and File on retry.
function conversation(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new TypeError('Invalid conversation ID.')
  return `/api/support/conversations/${id}`
}

function supportError(status = 0, data) {
  const error = new Error(data?.error || 'Support request failed. Please try again.')
  error.status = status
  error.code = data?.code ?? (status === 0 ? 'NETWORK_ERROR' : status >= 400 ? 'REQUEST_FAILED' : 'INVALID_RESPONSE')
  return error
}

async function request(path, { method = 'GET', body, signal, attachment } = {}) {
  try {
    const response = await fetch(path, {
      method, credentials: 'same-origin', cache: 'no-store', signal, redirect: 'error',
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (response.ok && attachment) {
      const disposition = response.headers.get('Content-Disposition')
      const blob = await response.blob()
      if (!/^attachment;/i.test(disposition) || blob.type !== attachment.contentType ||
          blob.size !== attachment.size) throw supportError(response.status)
      return blob
    }
    const data = await response.json().catch(error => {
      if (error.name === 'AbortError') throw error
      return null
    })
    if (!response.ok) throw supportError(response.status, data)
    if (!data || typeof data !== 'object') throw supportError(response.status)
    return data
  } catch (error) {
    if (error.name === 'AbortError' || error.status !== undefined) throw error
    throw supportError()
  }
}

// Same-origin XHR sends the session cookie and reports multipart upload progress.
// The browser writes Content-Type including the boundary.
async function upload(path, form, signal, onProgress) {
  signal?.throwIfAborted()
  const xhr = new XMLHttpRequest()
  const cancel = () => xhr.abort()
  try {
    return await new Promise((resolve, reject) => {
      xhr.open('POST', path)
      xhr.responseType = 'json'
      xhr.upload.onprogress = event => onProgress?.({
        loaded: event.loaded, total: event.lengthComputable ? event.total : null,
      })
      xhr.onload = () => {
        if (xhr.status === 200 && xhr.response) resolve(xhr.response)
        else reject(supportError(xhr.status, xhr.response))
      }
      xhr.onerror = xhr.ontimeout = () => reject(supportError())
      xhr.onabort = () => reject(new DOMException('Upload cancelled.', 'AbortError'))
      signal?.addEventListener('abort', cancel)
      xhr.send(form)
    })
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

export async function sendSupportMessage(id, { clientMessageId, body = '', file }, { signal, onProgress } = {}) {
  const path = conversation(id) + '/messages'
  if (!clientMessageId) throw new TypeError('A client message ID is required.')
  let message
  if (file) {
    const form = new FormData()
    form.set('clientMessageId', clientMessageId)
    if (body) form.set('body', body)
    form.set('file', file)
    message = await upload(path, form, signal, onProgress)
  } else {
    message = await request(path, { method: 'POST', body: { clientMessageId, body }, signal })
  }
  if (message.clientMessageId !== clientMessageId.toLowerCase() || !!message.attachment !== !!file) {
    throw supportError(200)
  }
  return message
}

export function downloadSupportAttachment(id, attachment, { signal } = {}) {
  const path = conversation(id) + '/attachments/' + encodeURIComponent(attachment.id)
  return request(path, { signal, attachment })
}

export function syncSupportCart(id, cartItems, { signal } = {}) {
  const items = cartItems.map(({ product, quantity }) => ({ productId: product.id, quantity }))
  return request(conversation(id) + '/cart', { method: 'PUT', body: { items }, signal })
}

export function getSupportContext(id, { signal } = {}) {
  return request(conversation(id) + '/context', { signal })
}

// FINAL-04 owner conversation lifecycle. Keep all identity credentials in cookies.
const supportRoot = '/api/support'

export function establishSupportIdentity({ signal } = {}) {
  return request(supportRoot + '/identity', { method: 'POST', body: {}, signal })
}

export function listSupportConversations(after = 0, { signal } = {}) {
  return request(`${supportRoot}/conversations?after=${after}&limit=100`, { signal })
}

export function createSupportConversation(clientConversationId, { signal } = {}) {
  return request(supportRoot + '/conversations', { method: 'POST', body: { clientConversationId }, signal })
}

export function getSupportMessages(id, after = 0, { signal } = {}) {
  return request(`${conversation(id)}/messages?after=${after}&limit=100`, { signal })
}

export function closeSupportConversation(id, { signal } = {}) {
  return request(conversation(id) + '/close', { method: 'POST', body: {}, signal })
}

export function openSupportEvents(id, after = 0) {
  return new EventSource(`${conversation(id)}/events?after=${after}`)
}

export function listSupportQueue(after = 0, { signal } = {}) {
  return request(`${supportRoot}/queue?after=${after}&limit=100`, { signal })
}

export function claimSupportConversation(id, { signal } = {}) {
  return request(conversation(id) + '/claim', { method: 'POST', body: {}, signal })
}

export function openSupportQueueEvents(after = 0) {
  return new EventSource(`${supportRoot}/queue/events?after=${after}`)
}
