BEGIN;

CREATE TYPE "NotificationKind" AS ENUM ('DISCOUNT', 'REFUND');
CREATE TYPE "NotificationStatus" AS ENUM ('pending', 'sending', 'sent', 'failed');

CREATE TABLE "NotificationOutbox" (
  "id" SERIAL PRIMARY KEY,
  "kind" "NotificationKind" NOT NULL,
  "dedupeKey" VARCHAR(160) NOT NULL,
  "recipient" VARCHAR(254) NOT NULL,
  "payload" JSONB NOT NULL,
  "messageId" VARCHAR(254) NOT NULL,
  "status" "NotificationStatus" NOT NULL DEFAULT 'pending',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptAt" TIMESTAMPTZ(3),
  "leaseUntil" TIMESTAMPTZ(3),
  "sentAt" TIMESTAMPTZ(3),
  "lastError" VARCHAR(40),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotificationOutbox_state_check" CHECK (
    "attemptCount" >= 0 AND
    ("attemptCount" = 0) = ("lastAttemptAt" IS NULL) AND
    ("status" = 'sending') = ("leaseUntil" IS NOT NULL) AND
    ("status" = 'sent') = ("sentAt" IS NOT NULL) AND
    ("status" = 'failed') = ("lastError" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "NotificationOutbox_dedupeKey_key" ON "NotificationOutbox"("dedupeKey");
CREATE UNIQUE INDEX "NotificationOutbox_messageId_key" ON "NotificationOutbox"("messageId");
CREATE INDEX "NotificationOutbox_status_nextAttemptAt_id_idx" ON "NotificationOutbox"("status", "nextAttemptAt", "id");
CREATE INDEX "NotificationOutbox_status_leaseUntil_idx" ON "NotificationOutbox"("status", "leaseUntil");

COMMIT;
