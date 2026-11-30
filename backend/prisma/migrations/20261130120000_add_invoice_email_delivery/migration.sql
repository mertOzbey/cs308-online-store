-- Keep invoice mail retries attached to the already-confirmed order. SMTP is
-- deliberately outside the order transaction, so a delivery failure cannot
-- roll back stock, sales counts, or the invoice snapshot.
CREATE TYPE "InvoiceEmailStatus" AS ENUM ('pending', 'sent', 'failed');

CREATE TABLE "InvoiceEmailDelivery" (
    "orderId" INTEGER NOT NULL,
    "status" "InvoiceEmailStatus" NOT NULL DEFAULT 'pending',
    "messageId" VARCHAR(254) NOT NULL,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "lastError" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "InvoiceEmailDelivery_pkey" PRIMARY KEY ("orderId"),
    CONSTRAINT "InvoiceEmailDelivery_attemptCount_check" CHECK ("attemptCount" >= 0),
    CONSTRAINT "InvoiceEmailDelivery_sent_state_check" CHECK (
      ("status" = 'sent' AND "sentAt" IS NOT NULL AND "lastError" IS NULL)
      OR ("status" <> 'sent' AND "sentAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "InvoiceEmailDelivery_messageId_key"
ON "InvoiceEmailDelivery"("messageId");

ALTER TABLE "InvoiceEmailDelivery"
ADD CONSTRAINT "InvoiceEmailDelivery_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
