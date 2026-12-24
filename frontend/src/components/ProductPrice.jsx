import { formatPrice } from '../utils/productFormat.js'
import './ProductPrice.css'

export default function ProductPrice({ product, className = '' }) {
  if (product.discount) {
    const rate = String(product.discount.rate).replace(/\.?0+$/, '')
    return (
      <div className={`product-price product-price--discount ${className}`.trim()}>
        <p className="product-price__current">{formatPrice(product.price)}</p>
        <p className="product-price__original">{formatPrice(product.discount.originalPrice)}</p>
        <span className="product-price__badge">{rate}% off</span>
      </div>
    )
  }
  return <p className={`product-price ${className}`.trim()}>{formatPrice(product.price)}</p>
}