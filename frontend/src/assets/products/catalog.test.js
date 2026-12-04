import { expect, it } from 'vitest'
import { findProductImage } from './catalog.js'

it.each([
  ['VM-12 Rosewood', 'Velvet Matte Lipstick', 'velvet-matte-lipstick'],
  ['HS-30 30 ml', 'Hydrating Face Serum', 'hydrating-face-serum'],
  ['RP-50 50 ml', 'Rose Eau de Parfum', 'rose-eau-de-parfum'],
])('resolves %s by model or the original demo name', (model, name, filename) => {
  const asset = findProductImage({ model, name: 'Renamed product' })
  expect(asset).toContain(filename + '.webp')
  expect(findProductImage({ name })).toBe(asset)
})

it('distinguishes rehearsal items sharing a model and leaves unknown products unmapped', () => {
  expect(findProductImage({ serialNumber: 'Demo Lamp', model: '105' })).toContain('demo-lamp.webp')
  expect(findProductImage({ serialNumber: 'Last Unit', model: '105' })).toContain('last-unit.webp')
  expect(findProductImage({ id: 1, model: '105', name: 'Another item' })).toBeUndefined()
})

it('loads each of the assigned catalog images by exact serial number', async () => {
  const { default: catalog } = await import('../../../../backend/prisma/store-catalog.json')
  const categories = new Set([
    'Bath & Shower', 'Electrical Appliances', 'Fashion & Accessories',
    'Fragrance & Deodorant', 'Groceries & Household', 'Hair Care', 'Home & Living',
  ])
  const products = catalog.filter(category => categories.has(category.name))
    .flatMap(category => category.products)
  const images = products.map(({ serialNumber }) =>
    findProductImage({ serialNumber, model: 'VM-12 Rosewood', name: 'Renamed product' }))

  expect(products).toHaveLength(70)
  expect(new Set(images).size).toBe(70)
  for (const [index, image] of images.entries()) {
    expect(image).toContain(`/store-catalog/${products[index].serialNumber}.webp`)
  }
})
