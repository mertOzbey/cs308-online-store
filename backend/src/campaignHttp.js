import { CampaignError } from './campaignService.js';

const STATUS = {
  INVALID_CAMPAIGN: 400,
  INVALID_RATE: 400,
  DISCOUNT_ROUNDS_TO_ZERO: 400,
  DISCOUNT_HAS_NO_EFFECT: 400,
  PRODUCT_NOT_FOUND: 404,
  CAMPAIGN_NOT_FOUND: 404,
  PRODUCT_NOT_DISCOUNTABLE: 409,
  PRODUCT_IN_ACTIVE_CAMPAIGN: 409,
  STALE_PRICE: 409,
  IDEMPOTENCY_CONFLICT: 409,
};

export function campaignErrorResponse(error) {
  if (!(error instanceof CampaignError)) return null;
  const status = STATUS[error.code] ?? 409;
  const body = { code: error.code, error: error.message };
  if (error.productId !== undefined) body.productId = error.productId;
  if (error.campaignId !== undefined) body.campaignId = error.campaignId;
  if (error.currentPrice !== undefined) body.currentPrice = error.currentPrice;
  return { status, body };
}

export function parseCampaignId(raw) {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}