import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchCategories } from '../api/products.js'

const fields = { name: 'Product name', model: 'Model', serialNumber: 'Serial number',
  description: 'Description', warrantyStatus: 'Warranty status', distributorInformation: 'Distributor' }

async function catalog(path, method = 'GET', body) {
  const response = await fetch('/api/admin/catalog/' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'Request failed.')
  return response.status === 204 ? null : response.json()
}

export default function AdminCatalogPage() {
  const [data, setData] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const refresh = useCallback(async () => {
    const [products, categories] = await Promise.all([catalog('products'), fetchCategories({})])
    setData({ products, categories })
  }, [])
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [refresh])

  async function perform(action, success, form) {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      await action()
      form?.reset()
      setMessage(success)
      await refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  function addProduct(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form))
    values.categoryId = Number(values.categoryId)
    values.stockQuantity = Number(values.stockQuantity)
    perform(() => catalog('products', 'POST', values), 'Product added. Awaiting a sales price.', form)
  }

  return <section className="container py-5" style={{ maxWidth: 1040 }}>
    <p className="text-uppercase small fw-semibold mb-1">Product manager</p>
    <h1>Store management</h1>
    <nav className="d-flex gap-3 mb-4" aria-label="Management tools">
      <Link to="/admin/deliveries">Deliveries &amp; invoices</Link>
      <Link to="/admin/moderation">Review comments</Link>
    </nav>
    {error && <div role="alert" className="alert alert-danger">{error} <button onClick={() => refresh().then(() => setError('')).catch(e => setError(e.message))}>Refresh</button></div>}
    {message && <p role="status" className="alert alert-success">{message}</p>}
    {!data && !error && <p role="status">Loading inventory…</p>}
    {data && <fieldset disabled={busy} className="border-0 p-0">
      <details className="border rounded p-3 mb-2">
        <summary className="fw-semibold">Manage categories</summary>
        <form className="d-flex flex-wrap gap-2 my-3" onSubmit={event => {
          event.preventDefault()
          const form = event.currentTarget
          const name = new FormData(form).get('name')
          perform(() => catalog('categories', 'POST', { name }), 'Category added.', form)
        }}>
          <label>Category name <input name="name" required maxLength={1000} /></label>
          <button className="btn btn-outline-primary">Add category</button>
        </form>
        <form className="d-flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault()
          const id = new FormData(event.currentTarget).get('category')
          if (window.confirm('Remove this empty category?')) perform(() => catalog('categories/' + id, 'DELETE'), 'Category removed.')
        }}>
          <label>Category to remove <select name="category" required defaultValue="">
            <option value="">Select a category</option>
            {data.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
          <button className="btn btn-outline-danger">Remove category</button>
        </form>
      </details>
      <details className="border rounded p-3 mb-4">
        <summary className="fw-semibold">Add product</summary>
        <form className="row g-3 mt-1" onSubmit={addProduct}>
          {Object.entries(fields).map(([name, label]) => <label className="col-md-6" key={name}>{label}
            <input className="form-control" name={name} required maxLength={1000} />
          </label>)}
          <label className="col-md-6">Category<select name="categoryId" className="form-select" required defaultValue="">
            <option value="">Select a category</option>
            {data.categories.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
          </select></label>
          <label className="col-md-6">Stock quantity<input name="stockQuantity" className="form-control" type="number" min="0" max="2147483647" defaultValue="0" required /></label>
          <p className="mb-0">New products appear in the store after a sales manager sets their price.</p>
          <div><button className="btn btn-primary">Save product</button></div>
        </form>
      </details>
      <h2>Inventory</h2>
      <label className="mb-3">Find a product<input className="form-control" type="search" value={filter} onChange={e => setFilter(e.target.value)} /></label>
      <div className="table-responsive"><table className="table align-middle">
        <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th></th></tr></thead>
        <tbody>{data.products.filter(p => (p.name + ' ' + p.serialNumber).toLowerCase().includes(filter.toLowerCase())).map(p =>
          <tr key={p.id}><td><strong>{p.name}</strong><br /><small>{p.serialNumber}</small></td>
            <td>{p.category.name}</td><td>{p.listingState === 'awaiting_price' ? 'Awaiting price' : p.price + ' TRY'}</td>
            <td><form className="d-flex gap-2" onSubmit={e => {
              e.preventDefault()
              const stockQuantity = Number(new FormData(e.currentTarget).get('stock'))
              perform(() => catalog('products/' + p.id + '/stock', 'PATCH', { stockQuantity, previousQuantity: p.stockQuantity }), 'Stock updated.')
            }}>
              <input key={p.stockQuantity} aria-label={'Stock for ' + p.name} name="stock" type="number" min="0" max="2147483647" style={{width: '6em'}} defaultValue={p.stockQuantity} required />
              <button className="btn btn-outline-primary btn-sm">Save</button>
            </form></td>
            <td><button className="btn btn-link text-danger" onClick={() => {
              if (window.confirm('Remove ' + p.name + ' from the store?')) perform(() => catalog('products/' + p.id, 'DELETE'), 'Product removed.')
            }}>Remove</button></td></tr>)}</tbody>
      </table></div>
    </fieldset>}
  </section>
}
