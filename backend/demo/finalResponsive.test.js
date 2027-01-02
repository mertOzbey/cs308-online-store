import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { useTestDatabase } from '../test/helpers/testDatabase.js';
import { hashPassword } from '../src/passwords.js';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { seedDemo, startDemo, password } from './helpers/demoStore.js';

const { db } = useTestDatabase();

test('final role screens fit phone, tablet and desktop with measured local API responses', async t => {
  const { buyer, manager, lamp } = await seedDemo(db);
  const passwordHash = await hashPassword(password);
  const staff = role => db.user.create({ data: {
    name: role, email: role.toLowerCase() + '@example.test', role,
    passwordHash, taxId: 'Demo', homeAddress: 'Demo Street',
  } });
  const sales = await staff('SALES_MANAGER');
  const support = await staff('SUPPORT_AGENT');
  const order = await confirmApprovedOrder(db, {
    customerId: buyer.id, idempotencyKey: randomUUID(), payment: { status: 'approved' },
    quote: { amount: '12.50', currency: 'TRY' }, items: [{ productId: lamp.id, quantity: 1 }],
  });
  const { origin, browser } = await startDemo(t, db);
  const failures = [];
  const apiTimes = [];
  const pageErrors = [];
  async function pageFor(user) {
    const page = await browser.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('response', response => {
      if (response.url().startsWith(origin + '/api/') && response.status() >= 500) {
        failures.push({ path: new URL(response.url()).pathname, status: response.status() });
      }
    });
    page.on('requestfinished', request => {
      if (request.url().startsWith(origin + '/api/')) {
        const elapsed = request.timing().responseEnd;
        if (Number.isFinite(elapsed) && elapsed >= 0) apiTimes.push(elapsed);
      }
    });
    if (user) {
      await page.goto(origin + '/login');
      await page.getByLabel('Email address').fill(user.email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
    }
    return page;
  }
  const guest = await pageFor(null);
  const customer = await pageFor(buyer);
  const productManager = await pageFor(manager);
  const salesManager = await pageFor(sales);
  const agent = await pageFor(support);
  await customer.goto(origin + '/products');
  await customer.locator('.product-card').filter({ hasText: lamp.name })
    .getByRole('button', { name: 'Add to cart', exact: true }).click();
  await customer.getByRole('link', { name: 'Cart with 1 items', exact: true }).waitFor();
  await customer.getByRole('button', { name: /^Live support/ }).click();
  await customer.getByText('Waiting for a support representative').waitFor();
  await agent.getByRole('button', { name: 'Claim', exact: true }).click();
  await agent.getByRole('complementary', { name: 'Customer context' }).getByText(buyer.name, { exact: true }).waitFor();

  const groups = [
    ['guest', guest, ['/', '/products', '/products/' + lamp.id, '/cart', '/login', '/register']],
    ['customer', customer, ['/profile', '/orders', '/orders/' + order.id + '/invoice', '/favorites', '/checkout', '/cart']],
    ['product manager', productManager, ['/admin', '/admin/deliveries', '/admin/moderation']],
    ['sales manager', salesManager, ['/sales', '/sales/returns', '/sales/invoices', '/sales/reports']],
    ['support agent', agent, ['/support']],
  ];
  const started = performance.now();
  const views = [];
  for (const [role, page, routes] of groups) {
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of routes) {
        console.log(`Checking ${role} ${path} at ${width}px`);
        // The combined demo server reserves GET / for its API health response.
        // Reach the storefront home through its real client-side navigation.
        const response = await page.goto(origin + (path === '/' ? '/products' : path));
        assert.equal(response.status(), 200, role + ' ' + path);
        if (path === '/') await page.locator('.navbar-brand').click();
        await page.waitForURL(origin + path);
        await page.getByRole('main').getByRole('heading').first().waitFor();
        if (role === 'support agent') {
          await page.getByRole('button', { name: /^Conversation #/ }).click();
          await page.getByRole('complementary', { name: 'Customer context' }).getByText(buyer.name, { exact: true }).waitFor();
        }
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 0, `${role} ${path} overflows ${overflow}px at ${width}px`);
        views.push({ role, path, width });
      }
    }
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(pageErrors, []);
  assert.ok(apiTimes.length > 0);
  apiTimes.sort((a, b) => a - b);
  const percentile = fraction => Math.round(apiTimes[Math.ceil(apiTimes.length * fraction) - 1] * 100) / 100;
  console.log(JSON.stringify({
    roles: groups.length, renderedViews: views.length, widths: [375, 768, 1440],
    completedApiRequests: apiTimes.length, http5xx: failures.length,
    apiP50Ms: percentile(0.5), apiP95Ms: percentile(0.95),
    scenarioMs: Math.round(performance.now() - started),
    scope: 'isolated local correctness workload; no production capacity claim',
  }));
});
