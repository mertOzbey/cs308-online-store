import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
import batchB from '../prisma/catalog-metadata/batch-b.json' with { type: 'json' };
import { resolveCatalogField, validateDemoReference } from './catalog-metadata-policy.js';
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
      validateDemoReference(row);
      for (const key of fields) {
        if (row[key] === null && !row.unresolvedReason?.trim()) {
          throw new Error('Missing research explanation: ' + serial);
        }
        const { value, provenance } = resolveCatalogField(row, key);
        if (value === null) continue;
        if (typeof value !== 'string' || !value.trim() || value === placeholder ||
            product[key] !== value || (provenance === 'verified' && (!row.sourceUrls?.length ||
            !row.sourceUrls.every(url => ['https:', 'http:'].includes(new URL(url).protocol))))) {
          throw new Error('Invalid or inconsistent research for ' + serial + ' ' + key);
        }
      }
    }
  }
}

async function sync(tx, apply) {
  const rows = [...batchA, ...batchB];
  const products = await tx.product.findMany({
    where: { serialNumber: { in: rows.map(row => row.serialNumber) } },
    select: { serialNumber: true, warrantyStatus: true, distributorInformation: true, updatedAt: true },
  });
  const bySerial = new Map(products.map(product => [product.serialNumber, product]));
  const report = { mode: apply ? 'apply' : 'dry-run', examined: rows.length, currentFields: 0,
    appliedFields: 0, changes: [], conflicts: [], missingSerials: [], unresolved: [],
    researchUnresolved: [], provenance: { verified: 0, demo: 0, unresolved: 0 } };

  for (const row of rows) {
    const { serialNumber } = row;
    const product = bySerial.get(serialNumber);
    const researchUnresolved = fields.filter(key => row[key] === null);
    if (researchUnresolved.length) report.researchUnresolved.push({ serialNumber, fields: researchUnresolved });
    const unresolved = fields.filter(key => resolveCatalogField(row, key).value === null);
    if (unresolved.length) report.unresolved.push({ serialNumber, fields: unresolved });
    for (const key of fields) report.provenance[resolveCatalogField(row, key).provenance]++;
    if (!product) {
      report.missingSerials.push(serialNumber);
      continue;
    }
    const data = {};
    const where = { serialNumber, updatedAt: product.updatedAt };
    for (const field of fields) {
      const { value: desired } = resolveCatalogField(row, field);
      if (desired === null) continue;
      if (product[field] === desired) {
        report.currentFields++;
      } else if (product[field] === placeholder) {
        where[field] = placeholder;
        data[field] = desired;
        report.changes.push({ serialNumber, field, value: desired });
      } else {
        report.conflicts.push({ serialNumber, field, existing: product[field], researched: desired });
      }
    }
    const count = Object.keys(data).length;
    if (apply && count) {
      const result = await tx.product.updateMany({ where, data: { ...data, updatedAt: product.updatedAt } });
      if (result.count !== 1) throw new Error('Concurrent catalog edit. Retry for ' + serialNumber);
      report.appliedFields += count;
    }
  }
  return report;
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !['--apply', '--dry-run'].includes(args[0]))) {
    throw new Error('Usage: npm run db:sync-catalog-metadata -- [--dry-run | --apply]');
  }
  validateResearch();
  const report = await prisma.$transaction(tx => sync(tx, args[0] === '--apply'),
    { isolationLevel: 'Serializable', timeout: 30000 });
  console.log(JSON.stringify(report, null, 2));
} finally {
  await prisma.$disconnect();
}
