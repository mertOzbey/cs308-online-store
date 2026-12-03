ALTER TABLE "Product" ADD COLUMN "listingState" TEXT NOT NULL DEFAULT 'listed'
  CHECK ("listingState" IN ('listed', 'awaiting_price', 'removed'));
ALTER TABLE "Category" ADD COLUMN "removed" BOOLEAN NOT NULL DEFAULT false;
