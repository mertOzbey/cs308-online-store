async function request(path, options = {}) {
  let response

  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error

    throw new Error(
      'The moderation service is unavailable. Please try again.'
    )
  }

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(
      data?.error || 'Moderation request failed.'
    )

    error.status = response.status
    error.code = data?.code
    throw error
  }

  if (!data) {
    throw new Error(
      'Unexpected response from the moderation service.'
    )
  }

  return data
}

export function listPendingComments(signal) {
  return request('/api/moderation/comments', {
    method: 'GET',
    signal,
  })
}

export function approveComment(commentId) {
  return request(
    `/api/moderation/comments/${encodeURIComponent(commentId)}/approve`,
    { method: 'POST' }
  )
}

export function rejectComment(commentId) {
  return request(
    `/api/moderation/comments/${encodeURIComponent(commentId)}/reject`,
    { method: 'POST' }
  )
}
