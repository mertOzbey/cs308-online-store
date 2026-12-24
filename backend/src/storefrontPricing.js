const formatMoney = (value) => (typeof value?.toFixed === 'function' ? value.toFixed(2) : String(value));

export async function activeDiscountsByProductId(db, productIds) {
  if (!productIds.length) return new Map();
  const items = await db.campaignItem.findMany({
    where: { productId: { in: productIds }, endedAt: null, campaign: { state: 'active' } },
    include: { campaign: { select: { rate: true } } },
    orderBy: { productId: 'asc' },
  });
  const map = new Map();
  for (const item of items) {
    map.set(item.productId, {
      originalPrice: formatMoney(item.basePrice),
      rate: formatMoney(item.campaign.rate),
    });
  }
  return map;
}

export function withStorefrontDiscount(product, discounts) {
  const discount = discounts.get(product.id);
  if (!discount) return product;
  return { ...product, discount };
}

export async function attachStorefrontDiscounts(db, products) {
  const discounts = await activeDiscountsByProductId(db, products.map((product) => product.id));
  return products.map((product) => withStorefrontDiscount(product, discounts));
}