import ProductImage from '../components/ProductImage.jsx'
import { FavoriteControl } from '../components/Favorites.jsx'
import ProductReviews from '../components/ProductReviews.jsx'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchProductDetail } from '../api/reviews.js'
import { getStockStatus } from '../utils/productFormat.js'
import ProductPrice from '../components/ProductPrice.jsx'
import './ProductDetailPage.css'

export default function ProductDetailPage({
  onAddToCart,
  cartBusy = false,
  cartMessage = '',
  account,
}) {
  const { productId } = useParams()
  const [product, setProduct] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    setProduct(null)
    setLoading(true)
    setError('')

    fetchProductDetail(productId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setProduct(data)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err.message)
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [productId, retry])

  if (loading) {
    return <p role="status">Loading product...</p>
  }

  if (error || !product) {
    return (
      <section className="product-detail">
        <Link to="/products">Back to products</Link>
        <p role="alert">{error || 'Product not found.'}</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setRetry((value) => value + 1)}
        >
          Try again
        </button>
      </section>
    )
  }

  const stock = getStockStatus(product.stockQuantity)

  return (
    <section className="product-detail">
      <Link to="/products" className="detail-back">
        Back to products
      </Link>

      <div className="detail-grid">
        <ProductImage product={product} detail />

        <div className="detail-information">
          <p className="detail-category">
            {product.category?.name}
          </p>

          <h1>{product.name}</h1>
          <p>{product.description}</p>

          <ProductPrice product={product} className="detail-price" />

          <p className="detail-stock">{stock.label}</p>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!stock.canAddToCart || cartBusy}
            onClick={() => onAddToCart?.(product)}
          >
            {stock.canAddToCart ? 'Add to cart' : 'Sold out'}
          </button>

          <FavoriteControl product={product} />

          {cartMessage && <p role="status">{cartMessage}</p>}

          <dl className="detail-specifications">
            <dt>Product ID</dt>
            <dd>{product.id}</dd>

            <dt>Model</dt>
            <dd>{product.model}</dd>

            <dt>Serial number</dt>
            <dd>{product.serialNumber}</dd>

            <dt>Stock quantity</dt>
            <dd>{product.stockQuantity}</dd>

            <dt>Warranty status</dt>
            <dd>{product.warrantyStatus}</dd>

            <dt>Distributor information</dt>
            <dd>{product.distributorInformation}</dd>
          </dl>
        </div>
      </div>

      <ProductReviews key={product.id} product={product} account={account} />
    </section>
  )
}
