-- Keep the unique canonical email slot for the keyed lookup alias.
ALTER TABLE "User" ADD COLUMN "emailCipher" TEXT,
  ALTER COLUMN "name" TYPE TEXT, ALTER COLUMN "taxId" TYPE TEXT,
  ALTER COLUMN "homeAddress" TYPE TEXT;
ALTER TABLE "Order" ALTER COLUMN "customerName" TYPE TEXT,
  ALTER COLUMN "customerEmail" TYPE TEXT, ALTER COLUMN "deliveryAddress" TYPE TEXT;
ALTER TABLE "NotificationOutbox" ALTER COLUMN "recipient" TYPE TEXT;
