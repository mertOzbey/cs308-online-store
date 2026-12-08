import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
import batchB from '../prisma/catalog-metadata/batch-b.json' with { type: 'json' };
import { prisma } from '../src/db.js';

const fields = ['warrantyStatus', 'distributorInformation'];
const batches = [
  [batchA, ['Bath & Shower', 'Electrical Appliances', 'Fashion & Accessories', 'Fragrance & Deodorant', 'Groceries & Household', 'Hair Care', 'Home & Living']],
  [batchB, ['Hygiene & Health', 'Makeup', "Men's Grooming", 'Mother & Baby', 'Personal Care', 'Skin Care', 'Sun Care']],
];
const placeholder = 'Not specified';

function validateResearch() {
  const seen = new Set();
  const byCategory = new Map(catalog.map(category => [category.name, category.products]));
  if (catalog.length !== 14) throw new Error('Expected 14 catalog categories.');
  for (const [rows, categories] of batches) {
    const expected = new Map();
    for (const name of categories) {
      const products = byCategory.get(name);
      if (products?.length !== 10) throw new Error('Expected 10 products in ' + name);
      for (const product of products) expected.set(product.serialNumber, product);
    }
    if (rows.length !== 70 || expected.size !== 70) throw new Error('Invalid batch size.');
    for (const row of rows) {
      const serial = row.serialNumber;
      const product = expected.get(serial);
      if (!product || seen.has(serial)) throw new Error('Unexpected or duplicate serial: ' + serial);
      seen.add(serial);
      for (const key of fields) {
        const value = row[key];
        if (value === null) {
          if (!row.unresolvedReason?.trim()) throw new Error('Missing research explanation: ' + serial);
          continue;
        }
        if (typeof value !== 'string' || !value.trim() || value === placeholder ||
            product[key] !== value || !row.sourceUrls?.length ||
            !row.sourceUrls.every(url => ['https:', 'http:'].includes(new URL(url).protocol))) {
          throw new Error('Invalid or inconsistent research for ' + serial + ' ' + key);
        }
      }
    }
  }
}

async function sync(tx) {
  const rows = [...batchA, ...batchB];
  const products = await tx.product.findMany({
    where: { serialNumber: { in: rows.map(row => row.serialNumber) } },
    select: { serialNumber: true, warrantyStatus: true, distributorInformation: true, updatedAt: true },
  });
  const bySerial = new Map(products.map(product => [product.serialNumber, product]));
  const report = { mode: 'dry-run', examined: rows.length, currentFields: 0,
    appliedFields: 0, changes: [], conflicts: [], missingSerials: [], unresolved: [] };

  for (const row of rows) {
    const { serialNumber } = row;
    const product = bySerial.get(serialNumber);
    const unresolved = fields.filter(key => row[key] === null);
    if (unresolved.length) report.unresolved.push({ serialNumber, fields: unresolved });
    if (!product) {
      report.missingSerials.push(serialNumber);
      continue;
    }
    for (const field of fields) {
      const desired = row[field];
      if (desired === null) continue;
      if (product[field] === desired) {
        report.currentFields++;
      } else if (product[field] === placeholder) {
        report.changes.push({ serialNumber, field, value: desired });
      } else {
        report.conflicts.push({ serialNumber, field, existing: product[field], researched: desired });
      }
    }
  }
  return report;
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--dry-run')) {
    throw new Error('Usage: npm run db:sync-catalog-metadata -- [--dry-run]');
  }
  validateResearch();
  const report = await prisma.$transaction(sync,
    { isolationLevel: 'Serializable', timeout: 30000 });
  console.log(JSON.stringify(report, null, 2));
} finally {
  await prisma.$disconnect();
}
