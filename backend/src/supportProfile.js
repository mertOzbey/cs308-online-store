// Internal only. The conversation service must authorize the claim and resolve
// the customer id from its own persisted conversation, never a request body.
export async function supportProfile(db, customerId) {
  if (!Number.isSafeInteger(customerId) || customerId < 1) return null;
  return db.user.findFirst({
    where: { id: customerId, role: 'CUSTOMER' },
    select: { id: true, name: true },
  });
}
