import { discountedCents, formatPrice, formatRate, parsePrice, parseRate } from './campaignPricing.js';

const MAX_INT = 2_147_483_647;
export const MAX_CAMPAIGN_PRODUCTS = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const include = { items: { orderBy: { productId: 'asc' } } };
// Product-level conflicts a concurrent request with the same key may have caused by committing first.
const RACE_CODES = new Set(['STALE_PRICE', 'PRODUCT_IN_ACTIVE_CAMPAIGN']);

export class CampaignError extends Error {
  constructor(code, message, fields = {}) {
    super(message);
    this.name = 'CampaignError';
    this.code = code;
    Object.assign(this, fields);
  }
}

const validId = id => Number.isInteger(id) && id > 0 && id <= MAX_INT;
const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

export function campaignDto(campaign) {
  return {
    id: campaign.id,
    idempotencyKey: campaign.idempotencyKey,
    rate: campaign.rate.toFixed(2),
    state: campaign.state,
    createdAt: campaign.createdAt.toISOString(),
    endedAt: campaign.endedAt?.toISOString() ?? null,
    items: campaign.items.map(item => ({
      productId: item.productId,
      basePrice: item.basePrice.toFixed(2),
      discountedPrice: item.discountedPrice.toFixed(2),
      restored: item.restored,
    })),
  };
}

function parseApplyInput(input) {
  if (!isPlainObject(input)) throw new CampaignError('INVALID_CAMPAIGN', 'Provide a campaign request.');
  const { idempotencyKey, rate, products, ...extra } = input;
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey) || Object.keys(extra).length ||
      !Array.isArray(products) || !products.length || products.length > MAX_CAMPAIGN_PRODUCTS) {
    throw new CampaignError('INVALID_CAMPAIGN',
      `Provide a UUID idempotency key and 1 to ${MAX_CAMPAIGN_PRODUCTS} products.`);
  }
  const rateBp = parseRate(rate);
  if (rateBp === null) {
    throw new CampaignError('INVALID_RATE',
      'Enter a discount rate from 1 to 99.99 percent. To stop a discount, end its campaign.');
  }

  const seen = new Set();
  const lines = products.map(entry => {
    const { productId, previousPrice, ...rest } = isPlainObject(entry) ? entry : {};
    const baseCents = parsePrice(previousPrice);
    if (!validId(productId) || seen.has(productId) || Object.keys(rest).length || baseCents === null) {
      throw new CampaignError('INVALID_CAMPAIGN',
        'Each product needs a unique ID and the positive TRY price shown to the manager.');
    }
    seen.add(productId);
    return { productId, baseCents };
  });
  const items = lines.map(({ productId, baseCents }) => {
    const cents = discountedCents(baseCents, rateBp);
    if (cents === 0n) {
      throw new CampaignError('DISCOUNT_ROUNDS_TO_ZERO', 'This rate would make a product free.', { productId });
    }
    if (cents === baseCents) {
      throw new CampaignError('DISCOUNT_HAS_NO_EFFECT', 'This rate does not lower a product price.', { productId });
    }
    return { productId, basePrice: formatPrice(baseCents), discountedPrice: formatPrice(cents) };
  });
  items.sort((a, b) => a.productId - b.productId);
  return { idempotencyKey: idempotencyKey.toLowerCase(), rate: formatRate(rateBp), items };
}

function samePayload(campaign, request) {
  return campaign.rate.toFixed(2) === request.rate && campaign.items.length === request.items.length &&
    campaign.items.every((item, index) => item.productId === request.items[index].productId &&
      item.basePrice.toFixed(2) === request.items[index].basePrice);
}

async function findReplay(client, request) {
  const campaign = await client.campaign.findUnique({ where: { idempotencyKey: request.idempotencyKey }, include });
  if (!campaign) return null;
  if (!samePayload(campaign, request)) {
    throw new CampaignError('IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different campaign.');
  }
  return campaignDto(campaign);
}

// Runs after the conditional update matched nothing, so it sees the competing writer's commit.
async function rejectProduct(tx, { productId }) {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { listingState: true, price: true,
      campaignItems: { where: { endedAt: null }, select: { campaignId: true } } },
  });
  if (!product) throw new CampaignError('PRODUCT_NOT_FOUND', 'Product not found.', { productId });
  if (product.listingState !== 'listed') {
    throw new CampaignError('PRODUCT_NOT_DISCOUNTABLE', 'Only listed products can be discounted.', { productId });
  }
  if (product.campaignItems.length) {
    throw new CampaignError('PRODUCT_IN_ACTIVE_CAMPAIGN', 'This product is already discounted. End that campaign first.',
      { productId, campaignId: product.campaignItems[0].campaignId });
  }
  throw new CampaignError('STALE_PRICE', 'The price changed. Review the current price and try again.',
    { productId, currentPrice: product.price.toFixed(2) });
}

// The caller authenticates a SALES_MANAGER and trusted Origin before calling.
// afterApply(tx, campaign) runs once inside the creating transaction; it never runs on replay.
export async function applyCampaign(db, input, { afterApply } = {}) {
  const request = parseApplyInput(input);
  try {
    return await db.$transaction(async (tx) => {
      const replay = await findReplay(tx, request);
      if (replay) return replay;

      // Ascending IDs match checkout's lock order. previousPrice must still be the live price.
      for (const item of request.items) {
        const { count } = await tx.product.updateMany({
          where: { id: item.productId, listingState: 'listed', price: item.basePrice,
            campaignItems: { none: { endedAt: null } } },
          data: { price: item.discountedPrice },
        });
        if (count !== 1) await rejectProduct(tx, item);
      }

      const campaign = campaignDto(await tx.campaign.create({
        data: { idempotencyKey: request.idempotencyKey, rate: request.rate, items: { create: request.items } },
        include,
      }));
      await afterApply?.(tx, campaign);
      return campaign;
    }, { isolationLevel: 'ReadCommitted' });
  } catch (error) {
    const raced = error instanceof CampaignError ? RACE_CODES.has(error.code) : error?.code === 'P2002';
    if (!raced) throw error;
    const replay = await findReplay(db, request);
    if (replay) return replay;
    throw error;
  }
}

export async function listCampaigns(db, { limit = 50 } = {}) {
  const campaigns = await db.campaign.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: Math.min(Math.max(limit, 1), 50),
    include,
  });
  return campaigns.map(campaignDto);
}

// Ending is idempotent. A price someone changed during the campaign is kept and reported as not restored.
export async function endCampaign(db, input) {
  const { campaignId, ...extra } = isPlainObject(input) ? input : {};
  if (!validId(campaignId) || Object.keys(extra).length) {
    throw new CampaignError('INVALID_CAMPAIGN', 'Provide a valid campaign ID.');
  }
  return db.$transaction(async (tx) => {
    const endedAt = new Date();
    const { count } = await tx.campaign.updateMany({
      where: { id: campaignId, state: 'active' }, data: { state: 'ended', endedAt },
    });
    if (count) {
      const items = await tx.campaignItem.findMany({ where: { campaignId }, orderBy: { productId: 'asc' } });
      for (const item of items) {
        const restored = await tx.product.updateMany({
          where: { id: item.productId, price: item.discountedPrice }, data: { price: item.basePrice },
        });
        await tx.campaignItem.update({
          where: { campaignId_productId: { campaignId, productId: item.productId } },
          data: { endedAt, restored: restored.count === 1 },
        });
      }
    }
    const campaign = await tx.campaign.findUnique({ where: { id: campaignId }, include });
    if (!campaign) throw new CampaignError('CAMPAIGN_NOT_FOUND', 'Campaign not found.');
    return campaignDto(campaign);
  }, { isolationLevel: 'ReadCommitted' });
}
