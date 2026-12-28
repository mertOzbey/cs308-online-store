import { useEffect, useRef, useState } from 'react'
import { useOwnerSupport } from '../../hooks/useOwnerSupport.js'
import SupportMessages from './SupportMessages.jsx'
import SupportComposer from './SupportComposer.jsx'
import './SupportWidget.css'

function statusText(chat) {
  if (chat.connection === 'closed' || chat.conversation?.status === 'closed') return 'Conversation ended.'
  if (chat.connection === 'reconnecting') return 'Connection lost. Reconnecting…'
  if (chat.connection === 'connecting' || chat.connection === 'idle') return 'Connecting to support…'
  if (chat.connection === 'error') return 'Support is unavailable.'
  if (chat.conversation?.status === 'claimed') return 'A support representative has joined.'
  return 'Waiting for a support representative…'
}

export default function SupportWidget({ account, cartItems }) {
  const chat = useOwnerSupport(account, cartItems)
  const [open, setOpen] = useState(false)
  const launcher = useRef(null)
  const dismiss = useRef(null)
  function show() {
    setOpen(true)
    chat.setOpened(true)
  }
  function hide() {
    setOpen(false)
    chat.setOpened(false)
    launcher.current?.focus()
  }
  useEffect(() => {
    if (open) dismiss.current?.focus()
  }, [open])
  const closed = chat.conversation?.status === 'closed' || chat.connection === 'closed'
  const canSend = !!chat.conversation && !closed && !chat.closing && chat.connection === 'online'
  return (
    <aside className="support-dock" aria-label="Customer support">
      <button ref={launcher} type="button" className="support-launcher btn btn-primary"
        aria-expanded={open} aria-controls="support-panel" onClick={open ? hide : show}>
        <i className="bi bi-chat-dots" aria-hidden="true" /> Live support
        {chat.unread > 0 && <span className="support-unread" aria-label={chat.unread + ' unread messages'}>{chat.unread}</span>}
      </button>
      <span className="visually-hidden" aria-live="polite">{chat.unread > 0 ? chat.unread + ' unread support messages' : ''}</span>
      <section id="support-panel" className="support-panel" aria-labelledby="support-heading" hidden={!open}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); hide() }
        }}>
        <header className="support-header">
          <div><h2 id="support-heading">Live support</h2><p>We're here to help.</p></div>
          <button ref={dismiss} type="button" className="support-dismiss" aria-label="Minimize support" onClick={hide}>×</button>
        </header>
        <div className="support-status" role="status">
          <span className={'support-indicator ' + (chat.connection === 'online' && !closed ? 'support-indicator-live' : '')} aria-hidden="true" />
          {statusText(chat)}
        </div>
        {chat.conversation && <SupportMessages messages={chat.messages} onDownload={chat.downloadFile}
          downloadsDisabled={closed || chat.downloading || chat.connection !== 'online'} />}
        {chat.error && <p role="alert" className="support-error">{chat.error}</p>}
        {chat.cartError && <div className="support-error" role="status">{chat.cartError} <button type="button" onClick={chat.syncCart}>Retry cart sync</button></div>}
        {chat.connection === 'error' && <button className="btn btn-outline-primary support-retry" type="button" onClick={chat.restart}>Retry connection</button>}
        {closed && <button className="btn btn-primary support-retry" type="button" onClick={chat.restart}>Start new conversation</button>}
        {chat.conversation && !closed && <>
          <SupportComposer draft={chat.draft} sending={chat.sending} sendFailed={chat.sendFailed} progress={chat.progress}
            disabled={!canSend} onEdit={chat.edit} onSend={chat.sendDraft} onCancel={chat.cancel} />
          <button type="button" className="support-end" disabled={!canSend || chat.sending} onClick={chat.closeChat}>
            {chat.closing ? 'Ending conversation…' : 'End conversation'}
          </button>
        </>}
      </section>
    </aside>
  )
}
