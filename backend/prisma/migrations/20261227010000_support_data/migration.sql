BEGIN;
CREATE TABLE "SupportAttachment" (
  "id" UUID PRIMARY KEY,
  "messageId" INTEGER NOT NULL REFERENCES "SupportMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "uploader" VARCHAR(70) NOT NULL,
  "contentType" VARCHAR(32) NOT NULL CHECK ("contentType" IN ('application/pdf', 'image/jpeg', 'image/png', 'video/mp4')),
  "size" INTEGER NOT NULL CHECK ("size" BETWEEN 1 AND 5242880),
  "fingerprint" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SupportAttachment_messageId_key" ON "SupportAttachment"("messageId");
CREATE INDEX "SupportAttachment_uploader_createdAt_idx" ON "SupportAttachment"("uploader", "createdAt");

CREATE TABLE "SupportCart" (
  "conversationId" INTEGER PRIMARY KEY REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "items" JSONB NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
COMMIT;
