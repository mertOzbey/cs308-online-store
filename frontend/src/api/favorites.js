export async function requestFavorites({ productId, method = 'GET', signal } = {}) {
  const path = productId === undefined ? '/api/favorites' : '/api/favorites/' + encodeURIComponent(productId)
  const response = await fetch(path, { method, signal, credentials: 'same-origin' })
  if (!response.ok) {
    const error = new Error('Favorites are unavailable. Please try again.')
    error.status = response.status
    throw error
  }
  return method === 'GET' ? response.json() : null
}
