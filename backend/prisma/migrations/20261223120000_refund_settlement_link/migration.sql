-- Bind the existing nullable refund identity to its durable return request.
-- Cancellation voids retain NULL; historical purchase snapshots are unchanged.
ALTER TABLE "MockSettlement" ADD CONSTRAINT "MockSettlement_returnRequestId_fkey"
  FOREIGN KEY ("returnRequestId") REFERENCES "ReturnRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
