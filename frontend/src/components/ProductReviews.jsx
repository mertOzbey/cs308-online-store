import ReviewForm from './ReviewForm.jsx'
import { useEffect, useState } from 'react'
import { fetchApprovedComments } from '../api/reviews.js'

export default function ProductReviews({ product, account }) {
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  const [summary, setSummary] = useState(product.ratingSummary)
  const average = summary?.average ?? null
  const count = summary?.count ?? 0

  useEffect(() => {
    const controller = new AbortController()

    setLoading(true)
    setError('')
    setComments([])

    fetchApprovedComments(product.id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        if (!Array.isArray(data)) {
          throw new Error('Invalid comments response.')
        }
        setComments(data)
        setLoading(false)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err.message)
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [product.id, retry])

  return (
    <section className="product-reviews">
      <h2>Customer reviews</h2>

      <div className="review-summary">
        {average === null ? (
          <p>No ratings yet.</p>
        ) : (
          <>
            <span className="review-stars" aria-hidden="true">
              {'★'.repeat(Math.max(0, Math.min(5, Math.round(average))))}
              {'☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(average))))}
            </span>
            <strong>{Number(average).toFixed(2)} / 5</strong>
          </>
        )}
        <p>{count} {count === 1 ? 'rating' : 'ratings'}</p>
      </div>

      <ReviewForm
        key={`${product.id}:${account?.id ?? 'guest'}`}
        productId={product.id}
        account={account}
        onReviewed={setSummary}
      />

      <h3>Approved comments</h3>

      {loading && <p role="status">Loading comments...</p>}

      {error && (
        <div role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={() => setRetry((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && comments.length === 0 && (
        <p>No approved comments yet.</p>
      )}

      {!loading && !error && comments.map((comment) => (
        <article className="review-comment" key={comment.id}>
          <p>{comment.text}</p>
          <time dateTime={comment.createdAt}>
            {new Date(comment.createdAt).toLocaleDateString('en-GB')}
          </time>
        </article>
      ))}
    </section>
  )
}
