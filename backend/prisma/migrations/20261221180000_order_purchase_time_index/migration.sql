-- SCRUM-40: sales managers list invoices of all customers by purchase time.
-- Additive only: no table, column or existing index changes.
CREATE INDEX "Order_purchasedAt_id_idx" ON "Order"("purchasedAt" DESC, "id" DESC);
