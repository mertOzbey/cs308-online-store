import { useEffect, useRef } from 'react'

export function supportFileSize(bytes) {
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.ceil(bytes / 1024)) + ' KB'
}

// Shared presentational message list for the customer and the agent panel.
// Content is always text, never interpreted as HTML or an external URL.
export default function SupportMessages({ messages, ownSender = 'owner', onDownload, downloadsDisabled }) {
  const container = useRef(null)
  useEffect(() => { if (container.current) container.current.scrollTop = container.current.scrollHeight }, [messages])
  return (
    <div ref={container} className="support-messages" role="log" aria-label="Support messages" aria-live="polite">
      {!messages.length && <p className="support-empty">No messages yet. Send a message to start the conversation.</p>}
      {messages.map(message => {
        const own = message.sender === ownSender
        return (
          <article key={message.sequence} className={'support-message' + (own ? ' support-message-own' : '')}>
            <div className="support-message-meta">
              <strong>{own ? 'You' : ownSender === 'owner' ? 'Support' : 'Customer'}</strong>
              <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
            {message.body && <div className="support-message-body">{message.body}</div>}
            {message.attachment && (
              <button type="button" className="support-attachment" onClick={() => onDownload(message.attachment)}
                disabled={downloadsDisabled} aria-label={'Download ' + message.attachment.name}>
                <i className="bi bi-paperclip" aria-hidden="true" />
                <span>{message.attachment.name}<small>{supportFileSize(message.attachment.size)}</small></span>
                <i className="bi bi-download" aria-hidden="true" />
              </button>
            )}
          </article>
        )
      })}
    </div>
  )
}
