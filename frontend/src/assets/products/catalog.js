import lipstick from './velvet-matte-lipstick.webp'
import serum from './hydrating-face-serum.webp'
import perfume from './rose-eau-de-parfum.webp'
import lamp from './demo-lamp.webp'
import box from './last-unit.webp'

const catalogAssets = import.meta.glob('./store-catalog/*.webp', {
  eager: true,
  import: 'default',
  query: '?url',
})
const catalogBySerial = new Map(
  Object.entries(catalogAssets).map(([path, url]) => [
    path.slice('./store-catalog/'.length, -'.webp'.length),
    url,
  ]),
)

// The original storefront samples have model codes. The rehearsal products
// share a model but have distinct serial numbers. IDs vary across databases.
const byModel = new Map([
  ['VM-12 Rosewood', lipstick],
  ['HS-30 30 ml', serum],
  ['RP-50 50 ml', perfume],
])
const bySerial = new Map([
  ['Demo Lamp', lamp],
  ['Last Unit', box],
])
const byName = new Map([
  ['Velvet Matte Lipstick', lipstick],
  ['Hydrating Face Serum', serum],
  ['Rose Eau de Parfum', perfume],
])

export function findProductImage(product) {
  return catalogBySerial.get(product.serialNumber)
    ?? bySerial.get(product.serialNumber)
    ?? byModel.get(product.model)
    ?? byName.get(product.name)
}
