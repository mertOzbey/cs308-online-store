import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { confirmApprovedOrder } from '../src/approvedOrder.js';
import { applyCampaign, endCampaign, MAX_CAMPAIGN_PRODUCTS } from '../src/campaignService.js';
import { createDatabaseClient } from '../src/db.js';
import { loadInvoiceData } from '../src/invoiceData.js';
import { createMockBankAdapter } from '../src/mockBankAdapter.js';
import { createMockPaymentService } from '../src/mockPaymentService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const { db, url } = useTestDatabase();
const MAX_INT = 2_147_483_647;
const schema = new URL(url).searchParams.get('schema');

async function products(...specs) {
  const category = await db.category.create({ data: { name: randomUUID() } });
  const created = [];
  // Sequential inserts keep IDs in spec order, which the service also uses.
  for (const { price, stockQuantity = 5, listingState = 'listed', salesCount = 1 } of specs) {
    created.push(await db.product.create({ data: {
      name: 'Item ' + price, price, stockQuantity, salesCount, listingState, categoryId: category.id,
      serialNumber: randomUUID(), model: 'Demo', description: 'Demo', warrantyStatus: 'Standard',
      distributorInformation: 'Demo',
    } }));
  }
  return created;
}

const request = (rate, items, idempotencyKey = randomUUID()) => ({
  idempotencyKey, rate, products: items.map(p => ({ productId: p.id, previousPrice: p.price.toFixed(2) })),
});

async function snapshot(items) {
  const rows = await db.product.findMany({ where: { id: { in: items.map(p => p.id) } }, orderBy: { id: 'asc' } });
  return rows.map(({ id, price, stockQuantity, salesCount, listingState, categoryId }) =>
    ({ id, price: price.toFixed(2), stockQuantity, salesCount, listingState, categoryId }));
}

const prices = async items => (await snapshot(items)).map(p => p.price);
const campaignCount = () => db.campaign.count();

async function buy(product, quantity = 1) {
  const customer = await db.user.create({ data: {
    name: 'Buyer', email: randomUUID() + '@example.test', taxId: 'fixture',
    passwordHash: 'fixture', homeAddress: 'Demo street',
  } });
  const payments = createMockPaymentService({ prisma: db, bank: createMockBankAdapter() });
  const idempotencyKey = randomUUID();
  const approval = await payments.authorize(customer.id, {
    idempotencyKey, paymentToken: 'mock_approve', items: [{ productId: product.id, quantity }],
  });
  const order = await confirmApprovedOrder(db, { customerId: customer.id, idempotencyKey, ...approval });
  return { customerId: customer.id, orderId: order.id };
}

test('apply discounts listed products, even out of stock, and end restores the base price', async () => {
  const items = await products({ price: '100.00' }, { price: '19.99', stockQuantity: 0 });
  const before = await snapshot(items);
  const input = request('25', items);

  const campaign = await applyCampaign(db, input);
  assert.deepEqual(campaign, {
    id: campaign.id, idempotencyKey: input.idempotencyKey, rate: '25.00', state: 'active',
    createdAt: campaign.createdAt, endedAt: null,
    items: [
      { productId: items[0].id, basePrice: '100.00', discountedPrice: '75.00', restored: null },
      { productId: items[1].id, basePrice: '19.99', discountedPrice: '14.99', restored: null },
    ],
  });
  assert.deepEqual(await snapshot(items), before.map((p, i) => ({ ...p, price: ['75.00', '14.99'][i] })));

  const ended = await endCampaign(db, { campaignId: campaign.id });
  assert.equal(ended.state, 'ended');
  assert.ok(ended.endedAt);
  assert.deepEqual(ended.items.map(i => i.restored), [true, true]);
  assert.deepEqual(await snapshot(items), before);
});

test('checkout charges the live discounted price and the order keeps it after the campaign ends', async () => {
  const [item] = await products({ price: '100.00' });
  const campaign = await applyCampaign(db, request('12.5', [item]));
  const purchase = await buy(item, 2);
  const invoice = await loadInvoiceData(db, purchase);
  const order = await db.order.findUniqueOrThrow({ where: { id: purchase.orderId }, include: { items: true } });
  assert.equal(order.total.toFixed(2), '175.00');
  assert.equal(order.items[0].unitPrice.toFixed(2), '87.50');

  await endCampaign(db, { campaignId: campaign.id });
  assert.deepEqual(await prices([item]), ['100.00']);
  const after = await db.order.findUniqueOrThrow({ where: { id: purchase.orderId }, include: { items: true } });
  assert.deepEqual(after, order);
  assert.deepEqual(await loadInvoiceData(db, purchase), invoice);
});

test('removed, awaiting-price and missing products roll back the whole multi-product campaign', async () => {
  const [listed, removed, awaiting] = await products(
    { price: '50.00' }, { price: '20.00', listingState: 'removed' }, { price: '0.00', listingState: 'awaiting_price' });
  const before = await snapshot([listed, removed, awaiting]);
  const total = await campaignCount();
  await assert.rejects(applyCampaign(db, request('10', [listed, removed])),
    { code: 'PRODUCT_NOT_DISCOUNTABLE', productId: removed.id });
  await assert.rejects(applyCampaign(db, { ...request('10', [listed]),
    products: [{ productId: listed.id, previousPrice: '50.00' }, { productId: awaiting.id, previousPrice: '1.00' }] }),
  { code: 'PRODUCT_NOT_DISCOUNTABLE', productId: awaiting.id });
  await assert.rejects(applyCampaign(db, { ...request('10', [listed]),
    products: [{ productId: listed.id, previousPrice: '50.00' }, { productId: MAX_INT, previousPrice: '1.00' }] }),
  { code: 'PRODUCT_NOT_FOUND', productId: MAX_INT });
  assert.deepEqual(await snapshot([listed, removed, awaiting]), before);
  assert.equal(await campaignCount(), total);
});

test('a stale previous price returns 409 details and changes nothing', async () => {
  const [first, second] = await products({ price: '30.00' }, { price: '40.00' });
  await db.product.update({ where: { id: second.id }, data: { price: '41.00' } });
  const total = await campaignCount();
  await assert.rejects(applyCampaign(db, request('20', [first, second])),
    { code: 'STALE_PRICE', productId: second.id, currentPrice: '41.00' });
  assert.deepEqual(await prices([first, second]), ['30.00', '41.00']);
  assert.equal(await campaignCount(), total);
});

test('invalid rates, rounding to zero or no change and malformed requests never touch the database', async () => {
  const [item] = await products({ price: '0.01' });
  const total = await campaignCount();
  for (const rate of ['0', '100', '99.999', 25, '']) {
    await assert.rejects(applyCampaign(db, request(rate, [item])), { code: 'INVALID_RATE' });
  }
  await assert.rejects(applyCampaign(db, request('99.99', [item])),
    { code: 'DISCOUNT_ROUNDS_TO_ZERO', productId: item.id });
  await assert.rejects(applyCampaign(db, request('50', [item])),
    { code: 'DISCOUNT_HAS_NO_EFFECT', productId: item.id });
  const valid = request('10', [item]);
  for (const input of [
    null, { ...valid, idempotencyKey: 'not-a-uuid' }, { ...valid, extra: true }, { ...valid, products: [] },
    { ...valid, products: [...valid.products, ...valid.products] },
    { ...valid, products: [{ productId: item.id, previousPrice: '0.00' }] },
    { ...valid, products: [{ productId: item.id, previousPrice: 0.01 }] },
    { ...valid, products: [{ productId: '1', previousPrice: '0.01' }] },
    { ...valid, products: [{ ...valid.products[0], price: '0.01' }] },
    { ...valid, products: Array.from({ length: MAX_CAMPAIGN_PRODUCTS + 1 }, (_, i) =>
      ({ productId: i + 1, previousPrice: '1.00' })) },
  ]) {
    await assert.rejects(applyCampaign(db, input), { code: 'INVALID_CAMPAIGN' });
  }
  assert.deepEqual(await prices([item]), ['0.01']);
  assert.equal(await campaignCount(), total);
});

test('the same key and input replays one campaign; a different payload conflicts', async () => {
  const items = await products({ price: '80.00' }, { price: '60.00' });
  const input = request('15', items);
  const first = await applyCampaign(db, input);
  const total = await campaignCount();
  assert.deepEqual(await applyCampaign(db, { ...input, products: [...input.products].reverse() }), first);
  assert.deepEqual(await applyCampaign(db, { ...input, rate: '15.00',
    idempotencyKey: input.idempotencyKey.toUpperCase() }), first);
  for (const patch of [{ rate: '16' }, { products: input.products.slice(0, 1) },
    { products: [{ ...input.products[0], previousPrice: '68.00' }, input.products[1]] }]) {
    await assert.rejects(applyCampaign(db, { ...input, ...patch }), { code: 'IDEMPOTENCY_CONFLICT' });
  }
  assert.equal(await campaignCount(), total);
  assert.deepEqual(await prices(items), ['68.00', '51.00']);
});

test('concurrent duplicates and a fresh client replay one campaign without compounding', async () => {
  const items = await products({ price: '200.00' }, { price: '10.00' });
  const input = request('30', items);
  const results = await Promise.all(Array.from({ length: 6 }, () => applyCampaign(db, input)));
  for (const result of results) assert.deepEqual(result, results[0]);
  const fresh = createDatabaseClient(url);
  try {
    assert.deepEqual(await applyCampaign(fresh, input), results[0]);
  } finally {
    await fresh.$disconnect();
  }
  assert.equal(await db.campaign.count({ where: { idempotencyKey: input.idempotencyKey } }), 1);
  assert.deepEqual(await prices(items), ['140.00', '7.00']);
});

test('an active campaign blocks a second discount; concurrent campaigns have one winner', async () => {
  const [item, other] = await products({ price: '100.00' }, { price: '50.00' });
  const active = await applyCampaign(db, request('10', [item]));
  const [discounted] = await db.product.findMany({ where: { id: item.id } });
  await assert.rejects(applyCampaign(db, request('10', [other, discounted])),
    { code: 'PRODUCT_IN_ACTIVE_CAMPAIGN', productId: item.id, campaignId: active.id });
  assert.deepEqual(await prices([item, other]), ['90.00', '50.00']);

  const results = await Promise.allSettled(['20', '40'].map(rate => applyCampaign(db, request(rate, [other]))));
  const winners = results.filter(r => r.status === 'fulfilled');
  assert.equal(winners.length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'PRODUCT_IN_ACTIVE_CAMPAIGN');
  assert.deepEqual(await prices([other]), [winners[0].value.items[0].discountedPrice]);
  assert.equal(await db.campaignItem.count({ where: { productId: other.id, endedAt: null } }), 1);
});

test('end is idempotent, keeps a manually changed price and allows a later campaign', async () => {
  const items = await products({ price: '100.00' }, { price: '20.00' });
  const campaign = await applyCampaign(db, request('50', items));
  await db.product.update({ where: { id: items[1].id }, data: { price: '12.00' } });

  const results = await Promise.all(Array.from({ length: 4 }, () => endCampaign(db, { campaignId: campaign.id })));
  for (const result of results) assert.deepEqual(result, results[0]);
  assert.deepEqual(results[0].items.map(i => i.restored), [true, false]);
  assert.deepEqual(await prices(items), ['100.00', '12.00']);
  assert.deepEqual(await endCampaign(db, { campaignId: campaign.id }), results[0]);

  const later = await applyCampaign(db, request('10', [items[0]]));
  assert.equal(later.items[0].discountedPrice, '90.00');
  await assert.rejects(endCampaign(db, { campaignId: MAX_INT }), { code: 'CAMPAIGN_NOT_FOUND' });
  for (const input of [null, {}, { campaignId: '1' }, { campaignId: 0 }, { campaignId: 1, extra: 1 }]) {
    await assert.rejects(endCampaign(db, input), { code: 'INVALID_CAMPAIGN' });
  }
});

test('afterApply runs once inside the transaction and its failure rolls everything back', async () => {
  const [item] = await products({ price: '40.00' });
  const failing = request('25', [item]);
  await assert.rejects(applyCampaign(db, failing, { afterApply: async (tx, campaign) => {
    assert.equal((await tx.product.findUnique({ where: { id: item.id } })).price.toFixed(2), '30.00');
    assert.ok(await tx.campaign.findUnique({ where: { id: campaign.id } }));
    throw new Error('outbox unavailable');
  } }), /outbox unavailable/);
  assert.deepEqual(await prices([item]), ['40.00']);
  assert.equal(await db.campaign.count({ where: { idempotencyKey: failing.idempotencyKey } }), 0);

  const calls = [];
  const afterApply = async (_tx, campaign) => { calls.push(campaign.id); };
  const input = request('25', [item]);
  const campaign = await applyCampaign(db, input, { afterApply });
  await applyCampaign(db, input, { afterApply });
  assert.deepEqual(calls, [campaign.id]);
});

test('database constraints enforce rate, price, state pairing and one active item per product', async () => {
  const [item, other] = await products({ price: '10.00' }, { price: '10.00' });
  const create = data => db.campaign.create({ data: { idempotencyKey: randomUUID(), rate: '10', ...data } });
  for (const rate of ['0.99', '100']) {
    await assert.rejects(create({ rate }), /Campaign_rate_check/);
  }
  await assert.rejects(db.$executeRawUnsafe(`INSERT INTO "${schema}"."Campaign" ("idempotencyKey", "rate", "updatedAt")
    VALUES ($1::uuid, 'NaN'::numeric, now())`, randomUUID()), /Campaign_rate_check/);
  await assert.rejects(create({ state: 'ended' }), /Campaign_state_check/);
  await assert.rejects(create({ endedAt: new Date() }), /Campaign_state_check/);

  const { id: campaignId } = await create({});
  const line = { campaignId, productId: item.id, basePrice: '10.00', discountedPrice: '9.00' };
  for (const patch of [{ discountedPrice: '0.00' }, { discountedPrice: '10.00' }]) {
    await assert.rejects(db.campaignItem.create({ data: { ...line, ...patch } }), /CampaignItem_price_check/);
  }
  await assert.rejects(db.$executeRawUnsafe(`INSERT INTO "${schema}"."CampaignItem"
    ("campaignId", "productId", "basePrice", "discountedPrice") VALUES ($1, $2, 'NaN'::numeric, 9)`,
  campaignId, item.id), /CampaignItem_price_check/);
  await assert.rejects(db.campaignItem.create({ data: { ...line, restored: true } }), /CampaignItem_end_check/);
  await db.campaignItem.create({ data: line });
  const { id: secondId } = await create({});
  await assert.rejects(db.campaignItem.create({ data: { ...line, campaignId: secondId } }), { code: 'P2002' });
  await db.campaignItem.create({ data: { ...line, campaignId: secondId, endedAt: new Date(), restored: false } });
  await db.campaignItem.create({ data: { ...line, campaignId: secondId, productId: other.id } });
});
