import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import { prisma } from '../src/db.js';

try {
  const result = await prisma.$transaction(async tx => {
    const categories = await tx.category.createMany({
      data: catalog.map(({ name, description }) => ({ name, description })),
      skipDuplicates: true,
    });
    const stored = await tx.category.findMany({
      where: { name: { in: catalog.map(category => category.name) } },
      select: { id: true, name: true },
    });
    const ids = new Map(stored.map(category => [category.name, category.id]));
    const products = await tx.product.createMany({
      data: catalog.flatMap(category => category.products.map(product => ({
        ...product, categoryId: ids.get(category.name),
      }))),
      skipDuplicates: true,
    });
    return { categories: categories.count, products: products.count };
  });
  console.log(`Catalog loaded: added ${result.categories} categories and ${result.products} products.`);
} finally {
  await prisma.$disconnect();
}
