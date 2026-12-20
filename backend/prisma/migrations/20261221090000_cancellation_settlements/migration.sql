BEGIN;

ALTER TYPE "OrderStatus" ADD VALUE 'cancelled';
-- Compare as text because the new enum value cannot be used until commit.
ALTER TABLE "Order"
  ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "Order_cancellation_check" CHECK (
    ("status"::text = 'cancelled') = ("cancelledAt" IS NOT NULL)
  );

CREATE TYPE "MockSettlementKind" AS ENUM ('CANCEL_VOID', 'RETURN_REFUND');

CREATE TABLE "MockSettlement" (
  "id" SERIAL PRIMARY KEY,
  "orderId" INTEGER NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" "MockSettlementKind" NOT NULL,
  "operationKey" TEXT NOT NULL UNIQUE,
  "returnRequestId" INTEGER UNIQUE,
  "amount" DECIMAL(24,2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'TRY',
  "mockReference" TEXT NOT NULL UNIQUE,
  "confirmedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MockSettlement_money_check" CHECK (
    "currency" = 'TRY' AND "amount" > 0 AND "amount" <> 'NaN'::numeric
  ),
  CONSTRAINT "MockSettlement_reference_check" CHECK (btrim("mockReference") <> ''),
  -- Canonical keys allow one void per order and multiple distinct returns.
  CONSTRAINT "MockSettlement_operation_check" CHECK (
    ("kind" = 'CANCEL_VOID' AND "returnRequestId" IS NULL
      AND "operationKey" = 'cancel:' || "orderId"::text)
    OR
    ("kind" = 'RETURN_REFUND' AND "returnRequestId" IS NOT NULL AND "returnRequestId" > 0
      AND "operationKey" = 'return:' || "returnRequestId"::text)
  )
);

CREATE INDEX "MockSettlement_orderId_idx" ON "MockSettlement"("orderId");

COMMIT;
