import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
import batchB from '../prisma/catalog-metadata/batch-b.json' with { type: 'json' };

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

validateResearch();
