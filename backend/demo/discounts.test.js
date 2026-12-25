import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useTestDatabase } from '../test/helpers/testDatabase.js'
import { hashPassword } from '../src/passwords.js'
import { password, seedDemo, startDemo } from './helpers/demoStore.js'

const { db } = useTestDatabase()

test('sales manager applies 25 percent discount and customer purchases at 75 TRY', async (t) => {
  const { origin, browser } = await startDemo(t, db)
  const { buyer, lamp } = await seedDemo(db)
  const salesManager = await db.user.create({ data: {
    name: 'sales', role: 'SALES_MANAGER', email: 'sales@example.test', taxId: 'sales',
    homeAddress: 'Demo Street 105', passwordHash: await hashPassword(password),
  } })
  await db.product.update({ where: { id: lamp.id }, data: { price: '100.00', stockQuantity: 5 } })

  async function signIn(page, account, path) {
    await page.goto(path)
    await page.waitForURL(/\/login(?:\?|$)/)
    await page.getByLabel('Email address').fill(account.email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(url => url.pathname === path)
  }

  const manager = await browser.newPage({ baseURL: origin })
  const shop = await browser.newPage({ baseURL: origin })
  await signIn(manager, salesManager, '/sales')
  const row = manager.locator('li', { has: manager.getByRole('heading', { name: 'Demo Lamp' }) })
  await row.getByLabel('Include in discount selection').check()
  await manager.getByLabel('Discount rate (%)').fill('25')
  await manager.getByRole('button', { name: /Apply to 1 product/ }).click()
  await manager.getByRole('button', { name: 'Confirm' }).click()
  await manager.getByRole('status').filter({ hasText: 'Discount applied' }).waitFor()

  // Checkout needs a customer session; the storefront shows lira in tr-TR format.
  await signIn(shop, buyer, '/orders')
  await shop.goto('/products/' + lamp.id)
  await shop.getByText('₺75,00').waitFor()
  await shop.getByText('25% off').waitFor()
  await shop.getByRole('button', { name: 'Add to cart' }).click()
  await shop.getByRole('link', { name: 'Cart with 1 items' }).waitFor()
  await shop.goto('/checkout')
  await shop.getByLabel('Test card number').fill('4242 4242 4242 4242')
  const [payment] = await Promise.all([
    shop.waitForResponse(response => response.url() === origin + '/api/checkout'),
    shop.getByRole('button', { name: 'Pay now' }).click(),
  ])
  assert.equal(payment.status(), 201)
  assert.equal((await payment.json()).order.total, '75.00')
})
