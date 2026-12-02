// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import ProductDetailPage from './ProductDetailPage.jsx'
import ProductCard from '../components/ProductCard.jsx'

const product = {
  id: 1,
  name: 'Velvet Lipstick',
  model: 'VL-100',
  serialNumber: 'SERIAL-001',
  description: 'Luxury velvet lipstick.',
  stockQuantity: 12,
  price: '450.00',
  warrantyStatus: 'No warranty',
  distributorInformation: 'Sulina Exclusive',
  category: { id: 1, name: 'Makeup' },
  ratingSummary: { average: 4, count: 2 },
}

const customer = {
  id: 10,
  role: 'CUSTOMER',
}

function reply(data, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })
}

function setup({
  item = product,
  account = null,
  delivered = false,
  submitStatus = 201,
} = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    if (url.endsWith('/products/1/reviews')) {
      if (submitStatus !== 201) {
        return reply({ error: 'Review rejected.' }, submitStatus)
      }

      return reply({
        rating: 5,
        comment: { id: 2, status: 'pending' },
        ratingSummary: { average: 4.5, count: 2 },
      }, 201)
    }

    if (url.endsWith('/products/1/comments')) {
      return reply([
        {
          id: 1,
          text: 'Beautiful lipstick!',
          createdAt: '2026-12-01T12:00:00Z',
        },
      ])
    }

    if (url.endsWith('/api/orders')) {
      return reply([
        {
          status: delivered ? 'delivered' : 'processing',
          items: [{ productId: 1 }],
        },
      ])
    }

    if (url.endsWith('/products/1')) {
      return reply(item)
    }

    return reply({ error: 'Not found' }, 404)
  })

  vi.stubGlobal('fetch', fetchMock)

  const onAddToCart = vi.fn()

  render(
    <MemoryRouter initialEntries={['/products/1']}>
      <Routes>
        <Route
          path="/products/:productId"
          element={
            <ProductDetailPage
              account={account}
              onAddToCart={onAddToCart}
            />
          }
        />
      </Routes>
    </MemoryRouter>
  )

  return { fetchMock, onAddToCart }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('displays product details and specifications', async () => {
  setup()

  expect(
    await screen.findByRole('heading', {
      name: 'Velvet Lipstick',
    })
  ).toBeInTheDocument()

  for (const value of [
    'VL-100',
    'SERIAL-001',
    'Luxury velvet lipstick.',
    '12 in stock',
    'No warranty',
    'Sulina Exclusive',
    'Makeup',
    '₺450,00',
  ]) {
    expect(screen.getByText(value)).toBeInTheDocument()
  }
})

it('displays average ratings and approved comments', async () => {
  setup()

  expect(
    await screen.findByText('4.00 / 5')
  ).toBeInTheDocument()

  expect(screen.getByText('2 ratings')).toBeInTheDocument()

  expect(
    await screen.findByText('Beautiful lipstick!')
  ).toBeInTheDocument()
})

it('preserves add to cart behavior', async () => {
  const { onAddToCart } = setup()

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Add to cart',
    })
  )

  expect(onAddToCart).toHaveBeenCalledWith(product)
})

it('prevents adding out-of-stock products', async () => {
  const { onAddToCart } = setup({
    item: { ...product, stockQuantity: 0 },
  })

  const button = await screen.findByRole('button', {
    name: 'Sold out',
  })

  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(onAddToCart).not.toHaveBeenCalled()
})

it('asks guests to sign in before reviewing', async () => {
  setup()

  expect(
    await screen.findByRole('link', { name: 'Sign in' })
  ).toHaveAttribute('href', '/login')

  expect(
    screen.queryByRole('button', { name: 'Submit review' })
  ).not.toBeInTheDocument()
})

it('prevents reviews for undelivered purchases', async () => {
  setup({ account: customer, delivered: false })

  expect(
    await screen.findByText(
      'You can review only products delivered to you.'
    )
  ).toBeInTheDocument()

  expect(
    screen.queryByRole('button', { name: 'Submit review' })
  ).not.toBeInTheDocument()
})

it('submits a review and updates the rating summary', async () => {
  const { fetchMock } = setup({
    account: customer,
    delivered: true,
  })

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Rate 5 stars',
    })
  )

  fireEvent.change(screen.getByLabelText('Your comment'), {
    target: { value: 'Excellent product!' },
  })

  fireEvent.click(
    screen.getByRole('button', { name: 'Submit review' })
  )

  expect(
    await screen.findByText(
      'Your comment is awaiting moderation.'
    )
  ).toBeInTheDocument()

  expect(screen.getByText('4.50 / 5')).toBeInTheDocument()

  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining('/products/1/reviews'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        rating: 5,
        comment: 'Excellent product!',
      }),
    })
  )

  expect(
    screen.queryByText('Excellent product!')
  ).not.toBeInTheDocument()
})

it('links catalog products to their detail pages', () => {
  render(
    <MemoryRouter>
      <ProductCard product={product} showDetailLink />
    </MemoryRouter>
  )

  expect(
    screen.getByRole('link', { name: 'Velvet Lipstick' })
  ).toHaveAttribute('href', '/products/1')
})
