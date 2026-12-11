import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import { prisma } from '../src/db.js';

const products = catalog.flatMap(category => category.products);

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !['--apply', '--dry-run'].includes(args[0]))) {
    throw new Error('Usage: npm run db:sync-catalog-descriptions -- [--dry-run | --apply]');
  }
  if (products.length !== 140 || new Set(products.map(product => product.serialNumber)).size !== 140 ||
      products.some(product => !product.description?.trim())) {
    throw new Error('Expected 140 unique catalog products with descriptions.');
  }
  const apply = args[0] === '--apply';
  const report = await prisma.$transaction(async tx => {
    const stored = await tx.product.findMany({
      where: { serialNumber: { in: products.map(product => product.serialNumber) } },
      select: { serialNumber: true, name: true, description: true, updatedAt: true },
    });
    const bySerial = new Map(stored.map(product => [product.serialNumber, product]));
    // Validate the entire match before writing any descriptions.
    for (const product of products) {
      const existing = bySerial.get(product.serialNumber);
      if (!existing || existing.name !== product.name) {
        throw new Error('Missing or mismatched catalog product: ' + product.serialNumber);
      }
    }
    const changes = products.filter(product =>
      bySerial.get(product.serialNumber).description !== product.description);
    if (apply) {
      for (const product of changes) {
        const existing = bySerial.get(product.serialNumber);
        const result = await tx.product.updateMany({
          where: { serialNumber: product.serialNumber, name: existing.name,
            description: existing.description, updatedAt: existing.updatedAt },
          data: { description: product.description, updatedAt: existing.updatedAt },
        });
        if (result.count !== 1) throw new Error('Concurrent catalog edit: ' + product.serialNumber);
      }
    }
    return { mode: apply ? 'apply' : 'dry-run', examined: products.length,
      current: products.length - changes.length, pending: changes.length,
      updated: apply ? changes.length : 0, serialNumbers: changes.map(product => product.serialNumber) };
  }, { isolationLevel: 'Serializable', timeout: 30000 });
  console.log(JSON.stringify(report, null, 2));
} finally {
  await prisma.$disconnect();
}
