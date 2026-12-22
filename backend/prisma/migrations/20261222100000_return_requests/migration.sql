CREATE TYPE "ReturnStatus" AS ENUM ('pending', 'approved', 'received', 'refunded', 'rejected');
CREATE TABLE "ReturnRequest" (
  "id" SERIAL PRIMARY KEY,
  "orderId" INTEGER NOT NULL,
  "productId" INTEGER NOT NULL,
  "customerId" INTEGER NOT NULL,
  "idempotencyKey" UUID NOT NULL,
  "qty" INTEGER NOT NULL CHECK ("qty" > 0),
  "status" "ReturnStatus" NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "decidedAt" TIMESTAMPTZ(3),
  "decidedById" INTEGER,
  "decisionReason" VARCHAR(1000),
  "receivedAt" TIMESTAMPTZ(3),
  "receivedById" INTEGER,
  "refundedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ReturnRequest_orderId_productId_fkey" FOREIGN KEY ("orderId","productId") REFERENCES "OrderItem"("orderId","productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReturnRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReturnRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReturnRequest_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReturnRequest_customerId_idempotencyKey_key" ON "ReturnRequest"("customerId","idempotencyKey");
CREATE INDEX "ReturnRequest_orderId_productId_idx" ON "ReturnRequest"("orderId","productId");
CREATE INDEX "ReturnRequest_status_createdAt_idx" ON "ReturnRequest"("status","createdAt");
