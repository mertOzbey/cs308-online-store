BEGIN;

CREATE TYPE "CampaignState" AS ENUM ('active', 'ended');

CREATE TABLE "Campaign" (
  "id" SERIAL NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "rate" DECIMAL(5,2) NOT NULL,
  "state" "CampaignState" NOT NULL DEFAULT 'active',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "endedAt" TIMESTAMPTZ(3),

  CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Campaign_rate_check" CHECK ("rate" >= 1 AND "rate" <= 99.99),
  CONSTRAINT "Campaign_state_check" CHECK (("state" = 'ended') = ("endedAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "Campaign_idempotencyKey_key" ON "Campaign"("idempotencyKey");

CREATE TABLE "CampaignItem" (
  "campaignId" INTEGER NOT NULL,
  "productId" INTEGER NOT NULL,
  "basePrice" DECIMAL(12,2) NOT NULL,
  "discountedPrice" DECIMAL(12,2) NOT NULL,
  "endedAt" TIMESTAMPTZ(3),
  "restored" BOOLEAN,

  CONSTRAINT "CampaignItem_pkey" PRIMARY KEY ("campaignId", "productId"),
  CONSTRAINT "CampaignItem_price_check" CHECK (
    "basePrice" <> 'NaN'::numeric AND "discountedPrice" > 0 AND "discountedPrice" < "basePrice"
  ),
  CONSTRAINT "CampaignItem_end_check" CHECK (("endedAt" IS NULL) = ("restored" IS NULL))
);

CREATE INDEX "CampaignItem_productId_idx" ON "CampaignItem"("productId");
-- Discounts never compound: a product belongs to at most one active campaign.
CREATE UNIQUE INDEX "CampaignItem_active_product_key" ON "CampaignItem"("productId") WHERE "endedAt" IS NULL;

ALTER TABLE "CampaignItem" ADD CONSTRAINT "CampaignItem_campaignId_fkey"
  FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CampaignItem" ADD CONSTRAINT "CampaignItem_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
