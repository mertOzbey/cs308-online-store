BEGIN;
CREATE TYPE "SupportOwnerType" AS ENUM ('GUEST', 'CUSTOMER');
CREATE TYPE "SupportStatus" AS ENUM ('waiting', 'claimed', 'closed');
CREATE TYPE "SupportSender" AS ENUM ('owner', 'agent');
CREATE TABLE "SupportGuest" (
  "tokenHash" CHAR(64) PRIMARY KEY,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ(3),
  CONSTRAINT "SupportGuest_hash" CHECK ("tokenHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "SupportGuest_expiry" CHECK ("expiresAt" > "createdAt")
);
CREATE INDEX "SupportGuest_expiresAt_idx" ON "SupportGuest"("expiresAt");
CREATE TABLE "SupportConversation" (
  "id" SERIAL PRIMARY KEY,
  "ownerType" "SupportOwnerType" NOT NULL,
  "customerId" INTEGER REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "guestHash" CHAR(64) REFERENCES "SupportGuest"("tokenHash") ON DELETE RESTRICT ON UPDATE CASCADE,
  "clientConversationId" UUID NOT NULL,
  "agentId" INTEGER REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "status" "SupportStatus" NOT NULL DEFAULT 'waiting',
  "nextSequence" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "claimedAt" TIMESTAMPTZ(3),
  "closedAt" TIMESTAMPTZ(3),
  CONSTRAINT "SupportConversation_owner" CHECK (
    ("ownerType" = 'CUSTOMER' AND "customerId" IS NOT NULL AND "guestHash" IS NULL) OR
    ("ownerType" = 'GUEST' AND "customerId" IS NULL AND "guestHash" IS NOT NULL)
  ),
  CONSTRAINT "SupportConversation_state" CHECK (
    ("agentId" IS NULL) = ("claimedAt" IS NULL) AND
    ("status" <> 'waiting' OR "agentId" IS NULL) AND
    ("status" <> 'claimed' OR "agentId" IS NOT NULL) AND
    ("status" = 'closed') = ("closedAt" IS NOT NULL) AND "nextSequence" >= 0
  )
);
CREATE UNIQUE INDEX "SupportConversation_customerId_clientConversationId_key" ON "SupportConversation"("customerId", "clientConversationId");
CREATE UNIQUE INDEX "SupportConversation_guestHash_clientConversationId_key" ON "SupportConversation"("guestHash", "clientConversationId");
CREATE INDEX "SupportConversation_status_id_idx" ON "SupportConversation"("status", "id");
CREATE INDEX "SupportConversation_customerId_id_idx" ON "SupportConversation"("customerId", "id");
CREATE INDEX "SupportConversation_guestHash_id_idx" ON "SupportConversation"("guestHash", "id");
CREATE INDEX "SupportConversation_agentId_status_id_idx" ON "SupportConversation"("agentId", "status", "id");
CREATE TABLE "SupportMessage" (
  "id" SERIAL PRIMARY KEY,
  "conversationId" INTEGER NOT NULL REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "sequence" INTEGER NOT NULL CHECK ("sequence" > 0),
  "sender" "SupportSender" NOT NULL,
  "clientMessageId" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SupportMessage_conversationId_sequence_key" ON "SupportMessage"("conversationId", "sequence");
CREATE UNIQUE INDEX "SupportMessage_conversationId_sender_clientMessageId_key" ON "SupportMessage"("conversationId", "sender", "clientMessageId");
CREATE TABLE "SupportQueueEvent" (
  "id" INTEGER PRIMARY KEY,
  "conversationId" INTEGER NOT NULL REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "status" "SupportStatus" NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "SupportQueueCursor" ("id" INTEGER PRIMARY KEY CHECK ("id" = 1), "sequence" INTEGER NOT NULL DEFAULT 0);
INSERT INTO "SupportQueueCursor" ("id", "sequence") VALUES (1, 0);
COMMIT;
