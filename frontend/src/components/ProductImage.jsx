import { useState } from 'react'
import { findProductImage } from '../assets/products/catalog.js'
import './ProductImage.css'

export default function ProductImage({ product, detail = false }) {
  const source = findProductImage(product)
  const [failedSource, setFailedSource] = useState(null)
  return (
    <div className={'product-image' + (detail ? ' product-image--detail' : '')}>
      {source && source !== failedSource ? (
        <img src={source} alt={product.name} loading={detail ? 'eager' : 'lazy'}
          decoding="async" onError={() => setFailedSource(source)} />
      ) : (
        <span className="product-image__fallback" role="img" aria-label={product.name + ': image unavailable'}>
          <i className="bi bi-image" aria-hidden="true" />
          Image unavailable
        </span>
      )}
    </div>
  )
}
