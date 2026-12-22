# SCRUM-42 / SCRUM-43 — Return request and sales review

ReturnRequest is additive and references the original OrderItem composite primary key (orderId, productId). Each request stores customer, positive qty, customer-scoped UUID idempotency key, status, timestamps, decision/receipt actor and optional decision reason. Purchase snapshots and existing cancellation and MockSettlement models remain unchanged.

## Customer API
Authenticated CUSTOMER only. GET and POST /api/orders/:orderId/returns use the session owner; other owners see 404. POST accepts { productId, qty, idempotencyKey } only as authority-free input; server loads purchase price, original quantity and order status. Only delivered orders qualify from purchasedAt through purchasedAt + 30 × 24 hours inclusive. Pending, approved, received and refunded quantities reserve the original purchase; rejected quantities are released. Serializable transaction, item row locking and three bounded retries prevent oversubscription. Same key/payload returns the stored request (200); creation returns 201; different payload is 409. Other errors: 400 malformed input, 401 unauthenticated, 403 role, 404 missing order/item, 409 invalid state/quantity.

GET returns { orderId, eligible, deadline, items: [{ productId, name, purchasedQty, remainingQty }], requests }. Request DTO: id, orderId, productId, qty, status, itemName, purchasedQty, unitPrice, paidAmount (original unit price × qty, exact decimal strings), currency, createdAt, updatedAt, decidedAt, decidedById, decisionReason, receivedAt, receivedById, refundedAt; customer DTO also includes remainingQty.

## Sales API
SALES_MANAGER only. GET /api/sales/returns?status=pending (filter optional; any valid status); PATCH /api/sales/returns/:id/decision with { decision: "approve" | "reject", reason? }; POST /api/sales/returns/:id/receive. Atomic compare-and-set transitions: pending → approved/rejected; approved → received. Invalid transitions return 409, missing requests 404. Receipt records only physical possession, actor and timestamp.

## Follow-up refund contract
Prompt 04 owns actual refund execution. It should use ReturnRequest.id, require received state, use the actual purchase OrderItem.unitPrice × qty and currency, and transition atomically to refunded with refundedAt and the existing MockSettlement RETURN_REFUND record (returnRequestId, operationKey return:<id>). Receipt does not alter stock, sales count, ledger, order price, invoice or send email. Refunded is terminal and remains reserved. No refund execution endpoint or button is included here.

The customer order history and sales queue expose the status, original purchase amount and available quantities; only the appropriate status exposes actions.
