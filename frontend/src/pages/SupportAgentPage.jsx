import { useEffect, useState } from 'react'
import SupportMessages from '../components/support/SupportMessages.jsx'
import SupportComposer from '../components/support/SupportComposer.jsx'
import { formatWaitDuration, unreadCount, useAgentSupport } from '../hooks/useAgentSupport.js'
import '../components/support/SupportWidget.css'
import './SupportAgentPage.css'

function QueueList({ title, empty, conversations, selectedId, onSelect, action, now, showWait }) {
  return (
    <section className="support-agent-queue" aria-labelledby={title.replace(/\s+/g, '-').toLowerCase()}>
      <div className="support-agent-queue__header">
        <h2 id={title.replace(/\s+/g, '-').toLowerCase()}>{title}</h2>
        <span className="support-agent-queue__count" aria-label={`${conversations.length} conversations`}>{conversations.length}</span>
      </div>
      {!conversations.length && <p className="support-agent-empty" role="status">{empty}</p>}
      <ul className="support-agent-queue__list">
        {conversations.map(conversation => (
          <li key={conversation.id} className={'support-agent-queue__item' + (selectedId === conversation.id ? ' is-active' : '')}>
            <button type="button" className="support-agent-queue__select"
              onClick={() => onSelect(conversation.id)} aria-current={selectedId === conversation.id ? 'true' : undefined}>
              <span className="support-agent-queue__title">Conversation #{conversation.id}</span>
              {showWait && <span className="support-agent-queue__meta">Waiting {formatWaitDuration(conversation.createdAt, now)}</span>}
              <span className="support-agent-queue__meta">Updated {new Date(conversation.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </button>
            {action?.(conversation)}
          </li>
        ))}
      </ul>
    </section>
  )
}

function ContextPanel({ context, error, onRetry }) {
  if (error) {
    return (
      <div className="support-agent-context support-agent-context--error" role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={onRetry}>Refresh context</button>
      </div>
    )
  }
  if (!context) return <p className="support-agent-empty" role="status">Loading customer context…</p>
  if (context.source === 'guest') {
    return <p className="support-agent-context support-agent-context--guest" role="status">Guest conversation. No account profile is shown.</p>
  }
  const customer = context.customer
  return (
    <aside className="support-agent-context" aria-label="Customer context">
      <h3>Customer</h3>
      <p><strong>{customer.profile.name}</strong></p>
      <section>
        <h4>Cart snapshot</h4>
        {!customer.cart?.items?.length
          ? <p className="support-agent-muted">Cart is empty.</p>
          : <ul>{customer.cart.items.map(item => (
            <li key={item.productId}>#{item.productId} · {item.name ?? 'Unavailable'} × {item.quantity} · {item.unitPrice ?? '—'} TRY</li>
          ))}</ul>}
      </section>
      <section>
        <h4>Recent orders</h4>
        {!customer.orders.length
          ? <p className="support-agent-muted">No orders yet.</p>
          : <ul>{customer.orders.map(order => (
            <li key={order.orderId}>Order #{order.orderId} · {order.status} · {order.items.length} item(s)</li>
          ))}</ul>}
      </section>
      <section>
        <h4>Favorites</h4>
        {!customer.favorites.length
          ? <p className="support-agent-muted">No favorites listed.</p>
          : <ul>{customer.favorites.map(item => (
            <li key={item.productId}>#{item.productId} · {item.name} · {item.unitPrice} TRY</li>
          ))}</ul>}
      </section>
      <p className="support-agent-muted">Context as of {new Date(context.asOf).toLocaleString()}.</p>
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={onRetry}>Refresh context</button>
    </aside>
  )
}

export default function SupportAgentPage({ account }) {
  const support = useAgentSupport(account)
  const [now, setNow] = useState(Date.now())
  const [claimingId, setClaimingId] = useState(null)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const disabled = !support.chat.conversation || support.chat.connection === 'unauthorized' ||
    support.chat.conversation.status === 'closed' || support.chat.closing
  async function handleClaim(id) {
    setClaimingId(id)
    try { await support.claimConversation(id) }
    finally { setClaimingId(null) }
  }
  const lastSeen = support.seen[support.selectedId] ?? 0
  const unread = unreadCount(support.chat.conversation, support.chat.messages, lastSeen)
  return (
    <section className="support-agent-page" aria-labelledby="support-agent-title">
      <header className="support-agent-page__header">
        <p className="support-agent-page__eyebrow">SUPPORT AGENT</p>
        <h1 id="support-agent-title">Live conversations</h1>
        <p className="support-agent-page__intro">
          Claim waiting chats, reply in real time and review the customer snapshot. Queue rows never expose private profile fields.
        </p>
        <p className="support-agent-page__status" role="status">
          Queue connection: {support.queueConnection}
          {support.queueConnection === 'reconnecting' && ' · retrying'}
        </p>
      </header>
      {support.error && (
        <div className="support-agent-alert" role="alert">
          {support.error}
          <button type="button" className="btn btn-sm btn-outline-primary ms-2" onClick={support.refreshLists}>Refresh queue</button>
        </div>
      )}
      <div className="support-agent-layout">
        <div className="support-agent-sidebar">
          <QueueList title="Waiting queue" empty="No customers are waiting." now={now} showWait
            conversations={support.waiting} selectedId={support.selectedId} onSelect={support.selectConversation}
          action={conversation => (
            <span className="support-agent-queue__action">
              <button type="button" className="btn btn-sm btn-primary" disabled={claimingId !== null}
                onClick={event => { event.stopPropagation(); void handleClaim(conversation.id) }}>
                {claimingId === conversation.id ? 'Claiming…' : 'Claim'}
              </button>
            </span>
          )} />
          <QueueList title="Assigned to me" empty="No active conversations yet." now={now}
            conversations={support.assigned} selectedId={support.selectedId} onSelect={support.selectConversation} />
        </div>
        <div className="support-agent-workspace">
          {!support.selectedId && <p className="support-agent-empty" role="status">Select or claim a conversation to begin.</p>}
          {support.selectedId && (
            <>
              <header className="support-agent-chat__header">
                <div>
                  <h2>Conversation #{support.selectedId}</h2>
                  <p>{support.chat.conversation ? `Status: ${support.chat.conversation.status}` : 'Loading…'}
                    {unread > 0 && <span className="support-agent-unread">{unread} unread</span>}
                  </p>
                </div>
                <MotionButtons support={support} disabled={disabled} />
              </header>
              {support.chat.error && <p className="support-agent-alert" role="alert">{support.chat.error}</p>}
              <div className="support-agent-chat">
                <SupportMessages messages={support.chat.messages} ownSender="agent"
                  onDownload={support.downloadFile} downloadsDisabled={disabled || support.chat.downloading} />
                <SupportComposer draft={support.chat.draft} sending={support.chat.sending}
                  sendFailed={support.chat.sendFailed} progress={support.chat.progress} disabled={disabled}
                  onEdit={support.editDraft} onSend={support.sendDraft} onCancel={support.cancelSend} />
              </div>
              <ContextPanel context={support.chat.context} error={support.chat.contextError}
                onRetry={support.refreshContext} />
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function MotionButtons({ support, disabled }) {
  return (
    <div className="support-agent-chat__actions">
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={support.clearSelection}>Back to queue</button>
      {support.chat.conversation?.status !== 'closed' && (
        <button type="button" className="btn btn-sm btn-outline-danger" disabled={disabled}
          onClick={support.closeConversation}>
          {support.chat.closing ? 'Closing…' : 'Close conversation'}
        </button>
      )}
    </div>
  )
}
