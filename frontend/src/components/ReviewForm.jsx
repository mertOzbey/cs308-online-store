import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchReviewEligibility,
  submitReview,
} from '../api/reviews.js'

export default function ReviewForm({
  productId,
  account,
  onReviewed,
}) {
  const [eligible, setEligible] = useState(false)
  const [loading, setLoading] = useState(true)
  const [eligibilityError, setEligibilityError] = useState('')
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const pending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()

    setEligible(false)
    setEligibilityError('')
    setLoading(true)

    if (account?.role !== 'CUSTOMER') {
      setLoading(false)
      return () => controller.abort()
    }

    fetchReviewEligibility(productId, controller.signal)
      .then((allowed) => {
        if (!controller.signal.aborted) {
          setEligible(allowed)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setEligibilityError(err.message)
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [productId, account?.id, account?.role])

  async function handleSubmit(event) {
    event.preventDefault()

    if (pending.current || !eligible ||
        account?.role !== 'CUSTOMER') return

    const review = {}

    if (rating >= 1 && rating <= 5) {
      review.rating = rating
    }

    if (comment.trim()) {
      review.comment = comment.trim()
    }

    if (!review.rating && !review.comment) {
      setError('Please select a rating or write a comment.')
      return
    }

    pending.current = true
    setBusy(true)
    setError('')
    setSuccess('')

    try {
      const result = await submitReview(productId, review)

      onReviewed(result.ratingSummary)
      setComment('')
      setRating(0)

      setSuccess(
        result.comment
          ? 'Your comment is awaiting moderation.'
          : 'Your rating has been saved.'
      )
    } catch (err) {
      setError(err.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (account === undefined) {
    return <p role="status">Checking your session...</p>
  }

  if (!account) {
    return (
      <p>
        <Link
          to="/login"
          state={{ returnTo: `/products/${productId}` }}
        >Sign in</Link> to review a
        product delivered to you.
      </p>
    )
  }

  if (account.role !== 'CUSTOMER') return null

  if (loading) {
    return <p role="status">Checking review eligibility...</p>
  }

  if (eligibilityError) {
    return <p role="alert">{eligibilityError}</p>
  }

  if (!eligible) {
    return <p>You can review only products delivered to you.</p>
  }

  return (
    <form className="review-form" onSubmit={handleSubmit}>
      <h3>Write a review</h3>

      <fieldset disabled={busy}>
        <legend>Your rating</legend>

        <div className="rating-options">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              className={value <= rating ? 'selected-star' : ''}
              aria-label={`Rate ${value} stars`}
              aria-pressed={rating === value}
              onClick={() => setRating(
                rating === value ? 0 : value
              )}
            >
              {value <= rating ? '★' : '☆'}
            </button>
          ))}
        </div>

        <label htmlFor="review-comment">Your comment</label>

        <textarea
          id="review-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          maxLength={2000}
          rows={4}
          placeholder="Share your experience..."
        />

        <small>{comment.length}/2000</small>

        <p>Comments are published after moderator approval.</p>

        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || (!rating && !comment.trim())}
        >
          {busy ? 'Submitting...' : 'Submit review'}
        </button>
      </fieldset>

      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
    </form>
  )
}
