import { useEffect, useRef, useState } from 'react'
import { listPendingComments, approveComment, rejectComment } from '../api/moderation.js'
import './AdminModerationPage.css'

export default function AdminModerationPage() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  const [busy, setBusy] = useState({})
  const [errors, setErrors] = useState({})
  const [notice, setNotice] = useState('')
  const activeRequests = useRef(new Set())

  async function handleDecision(id, decision) {
    if (activeRequests.current.has(id)) return

    activeRequests.current.add(id)
    setBusy((previous) => ({ ...previous, [id]: true }))
    setErrors((previous) => ({ ...previous, [id]: null }))
    setNotice('')

    try {
      if (decision === 'approve') {
        await approveComment(id)
      } else {
        await rejectComment(id)
      }

      setResult((previous) => ({
        ...previous,
        comments: previous.comments.filter(
          (comment) => comment.id !== id
        ),
      }))

      setNotice(
        decision === 'approve'
          ? 'Comment approved successfully.'
          : 'Comment rejected successfully.'
      )
    } catch (error) {
      setErrors((previous) => ({
        ...previous,
        [id]: error.message,
      }))
    } finally {
      activeRequests.current.delete(id)
      setBusy((previous) => ({ ...previous, [id]: false }))
    }
  }

  useEffect(() => {
    const controller = new AbortController()

    listPendingComments(controller.signal)
      .then((comments) => {
        if (!controller.signal.aborted) {
          setResult({ attempt, comments })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResult({ attempt, error })
        }
      })

    return () => controller.abort()
  }, [attempt])

  const current = result?.attempt === attempt ? result : null
  const comments = current?.comments

  return (
    <section
      className="admin-moderation"
      aria-labelledby="moderation-title"
      aria-busy={!current}
    >
      <p className="moderation-eyebrow">
        PRODUCT MANAGER
      </p>

      <h1 id="moderation-title">Comment moderation</h1>

      <p className="moderation-intro">
        Review customer comments before they appear
        on product pages.
      </p>

      {notice && (
        <p className="moderation-success" role="status">
          {notice}
        </p>
      )}

      {!current && (
        <p role="status">Loading pending comments...</p>
      )}

      {current?.error && (
        <div className="moderation-error" role="alert">
          <p>{current.error.message}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {comments?.length === 0 && (
        <p className="moderation-empty" role="status">
          No pending comments.
        </p>
      )}

      {comments?.length > 0 && (
        <ul className="moderation-list">
          {comments.map((comment) => (
            <li
              key={comment.id}
              className="moderation-card"
            >
              <h2>{comment.product.name}</h2>
              <span className="moderation-status">
                Pending
              </span>
              <p className="moderation-text">
                {comment.text}
              </p>

              {errors[comment.id] && (
                <p className="moderation-error" role="alert">
                  {errors[comment.id]}
                </p>
              )}

              <div className="moderation-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={Boolean(busy[comment.id])}
                  onClick={() => handleDecision(comment.id, 'approve')}
                >
                  Approve
                </button>

                <button
                  type="button"
                  className="btn btn-outline-danger"
                  disabled={Boolean(busy[comment.id])}
                  onClick={() => handleDecision(comment.id, 'reject')}
                >
                  Reject
                </button>

                {busy[comment.id] && (
                  <span role="status">Processing...</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
