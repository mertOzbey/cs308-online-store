import { useEffect, useRef, useState } from 'react'
import { decideReturn, listSalesReturns, receiveReturn, refundReturn } from '../api/returns.js'
import { formatPrice } from '../utils/productFormat.js'

const states = ['pending', 'approved', 'received', 'refunded', 'rejected']
export default function SalesReturnsPage() {
  const [filter, setFilter] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [reasons, setReasons] = useState({})
  const [confirmed, setConfirmed] = useState({})
  const [refundConfirm, setRefundConfirm] = useState(null)
  const [refundResult, setRefundResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const active = useRef(null)
  const lock = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    listSalesReturns(filter, controller.signal).then(value => {
      if (!controller.signal.aborted) setRows(value)
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [filter, attempt])
  async function act(row, action) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    const signal = active.current.signal
    try {
      if (action === 'refund') {
        const result = await refundReturn(row.id, signal)
        if (signal.aborted) return
        setRefundResult(result)
        setRefundConfirm(null)
        setRows(previous => previous?.map(current => current.id === row.id ? { ...current, ...result } : current))
      } else if (action === 'receive') await receiveReturn(row.id, signal)
      else await decideReturn(row.id, action, reasons[row.id] || '', signal)
      if (!signal.aborted) {
        const refreshed = await listSalesReturns(filter, signal)
        if (!signal.aborted) setRows(refreshed)
      }
    } catch (e) { if (!signal.aborted) setError(e.message) }
    finally { lock.current = false; if (!signal.aborted) setBusy(false) }
  }
  return <section className="container py-4">
    <h1>Return requests</h1>
    <label className="mb-3">Filter status<select className="form-select" disabled={busy} value={filter} onChange={e => { setRows(null); setError(''); setRefundConfirm(null); setRefundResult(null); setFilter(e.target.value) }}>
      <option value="">All statuses</option>{states.map(s => <option key={s} value={s}>{s}</option>)}
    </select></label>
    {error && <div role="alert" className="alert alert-danger">{error} <button className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => { setError(''); setRows(null); setRefundConfirm(null); setAttempt(n => n+1) }}>Refresh</button></div>}
    {refundResult && <div role="status" className="alert alert-success">Refund confirmed: {formatPrice(refundResult.refund.amount)}. Reference: {refundResult.refund.reference}</div>}
    {!rows && !error && <p role="status">Loading return requests…</p>}
    {rows?.length === 0 && <p>No return requests.</p>}
    <div className="row g-3">{rows?.map(row => <article key={row.id} className="col-12 col-lg-6">
      <div className="card h-100 p-3">
        <h2 className="h5">Return #{row.id} · Order #{row.orderId}</h2>
        <p>{row.itemName} — {row.qty} of {row.purchasedQty} purchased · {formatPrice(row.paidAmount)}</p>
        <p>Status: <strong className="text-capitalize">{row.status}</strong></p>
        {row.decisionReason && <p>Reason: {row.decisionReason}</p>}
        {row.status === 'pending' && <>
          <label>Decision reason<textarea className="form-control" maxLength={1000} disabled={busy} value={reasons[row.id] || ''} onChange={e => setReasons(previous => ({ ...previous, [row.id]: e.target.value }))} /></label>
          <div className="d-flex gap-2 mt-2"><button className="btn btn-primary" disabled={busy} onClick={() => act(row, 'approve')}>Approve</button><button className="btn btn-outline-danger" disabled={busy} onClick={() => act(row, 'reject')}>Reject</button></div>
        </>}
        {row.status === 'approved' && <>
          <label><input type="checkbox" checked={!!confirmed[row.id]} disabled={busy} onChange={e => setConfirmed(previous => ({ ...previous, [row.id]: e.target.checked }))} /> Physical item received</label>
          <button className="btn btn-primary mt-2" disabled={busy || !confirmed[row.id]} onClick={() => act(row, 'receive')}>Confirm receipt</button>
        </>}
        {row.status === 'received' && <>
          <p className="small mb-2">Physical receipt recorded; refund not yet executed.</p>
          {refundConfirm === row.id ? <div role="group" aria-label={`Confirm refund for return ${row.id}`}>
            <p>Confirm the simulated refund of {formatPrice(row.paidAmount)} for {row.qty} item(s). The purchase price is final.</p>
            <div className="d-flex gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => act(row, 'refund')}>{busy ? 'Refunding…' : 'Confirm refund'}</button>
              <button className="btn btn-outline-secondary" disabled={busy} onClick={() => setRefundConfirm(null)}>Cancel</button>
            </div>
          </div> : <button className="btn btn-primary" disabled={busy} onClick={() => setRefundConfirm(row.id)}>Refund</button>}
        </>}
        {row.status === 'refunded' && row.refund && <p className="mb-0">Refunded amount: {formatPrice(row.refund.amount)}<br />Reference: {row.refund.reference}</p>}
      </div>
    </article>)}</div>
  </section>
}
