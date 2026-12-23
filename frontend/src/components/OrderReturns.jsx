import { useEffect, useRef, useState } from 'react'
import { getReturns, submitReturn } from '../api/returns.js'
import { formatPrice } from '../utils/productFormat.js'

export default function OrderReturns({ orderId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [product, setProduct] = useState('')
  const [qty, setQty] = useState('1')
  const [busy, setBusy] = useState(false)
  const pending = useRef(null)
  const active = useRef(null)
  const lock = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    getReturns(orderId, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value)
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [orderId, attempt])
  const available = data?.items.filter(item => item.remainingQty > 0) ?? []
  const selected = available.find(item => String(item.productId) === product) ?? available[0]
  async function submit(event) {
    event.preventDefault()
    if (lock.current || !selected || !data?.eligible) return
    const number = Number(qty)
    if (!Number.isInteger(number) || number < 1 || number > selected.remainingQty) return
    const payload = { productId: selected.productId, qty: number }
    const signature = JSON.stringify(payload)
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() }
    const signal = active.current.signal
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await submitReturn(orderId, { ...payload, idempotencyKey: pending.current.key }, signal)
      if (signal.aborted) return
      const refreshed = await getReturns(orderId, signal)
      if (signal.aborted) return
      pending.current = null
      setQty('1')
      setData(refreshed)
    } catch (e) { if (!signal.aborted) setError(e.message) }
    finally { lock.current = false; if (!signal.aborted) setBusy(false) }
  }
  return <section className="mt-3 border-top pt-3" aria-label={'Returns for order ' + orderId}>
    <h3 className="h6">Returns</h3>
    {error && <div role="alert" className="text-danger">{error} <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => { setError(''); setAttempt(n => n + 1) }}>Refresh returns</button></div>}
    {!data && !error && <p role="status">Loading returns…</p>}
    {data && <>
      <p className="small">Return window: 30 days from purchase (until {new Date(data.deadline).toLocaleString('en-GB', { timeZone: 'Europe/Istanbul' })}).</p>
      {data.items.map(item => <p key={item.productId} className="small mb-1">{item.name}: {item.remainingQty} of {item.purchasedQty} remaining</p>)}
      {data.eligible && selected ? <form onSubmit={submit} className="d-flex flex-wrap gap-2 align-items-end my-2">
        <label className="flex-grow-1">Return item<select className="form-select" value={selected.productId} disabled={busy} onChange={e => { setProduct(e.target.value); setQty('1') }}>
          {available.map(item => <option key={item.productId} value={item.productId}>{item.name}</option>)}
        </select></label>
        <label>Return quantity<input className="form-control" type="number" min="1" max={selected.remainingQty} step="1" required value={qty} disabled={busy} onChange={e => setQty(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy} type="submit">{busy ? 'Submitting…' : 'Request return'}</button>
      </form> : <p className="small">{data.eligible ? 'No remaining items to return.' : 'This order is outside the return window or is not delivered.'}</p>}
      {data.requests.length > 0 && <ul className="list-group mt-2">{data.requests.map(r => <li className="list-group-item" key={r.id}>
        {r.itemName} × {r.qty} — <strong className="text-capitalize">{r.status}</strong> · {formatPrice(r.paidAmount)}
        {r.decisionReason && <div className="small">{r.decisionReason}</div>}
        {r.status === 'refunded' && r.refund && <div className="small">Refunded amount: {formatPrice(r.refund.amount)}<br />Reference: {r.refund.reference}</div>}
      </li>)}</ul>}
    </>}
  </section>
}
