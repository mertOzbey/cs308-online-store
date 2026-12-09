import assert from 'node:assert/strict';
import { test } from 'node:test';
import batchA from '../prisma/catalog-metadata/batch-a.json' with { type: 'json' };
import batchB from '../prisma/catalog-metadata/batch-b.json' with { type: 'json' };
import catalog from '../prisma/store-catalog.json' with { type: 'json' };
import { resolveCatalogField, validateDemoReference, metadataFields } from '../scripts/catalog-metadata-policy.js';

test('all 140 catalog products retain research provenance and explicitly label demo metadata', () => {
  const bySerial = new Map(catalog.flatMap(c => c.products.map(p => [p.serialNumber, p])));
  const counts = { verified: 0, demo: 0, unresolved: 0 };
  for (const row of [...batchA, ...batchB]) {
    validateDemoReference(row);
    for (const field of metadataFields) {
      const resolved = resolveCatalogField(row, field);
      counts[resolved.provenance]++;
      assert.equal(bySerial.get(row.serialNumber)[field], resolved.value);
      if (resolved.provenance === 'demo') {
        assert.equal(row[field], null, 'Demo values must not become verified research.');
        assert.ok(resolved.value.startsWith('DEMO - '));
      }
    }
  }
  assert.equal(bySerial.size, 140);
  assert.deepEqual(counts, { verified: 10, demo: 270, unresolved: 0 });
});

test('demo references cannot replace verified research or use an unknown policy', () => {
  const base = { serialNumber: 'TEST', warrantyStatus: null, distributorInformation: null };
  assert.throws(() => validateDemoReference({ ...base, demoPolicyId: 'unknown', demoFields: ['warrantyStatus'] }), /Unknown demo/);
  assert.throws(() => validateDemoReference({ ...base, demoFields: ['price'] }), /unique, known/);
  assert.throws(() => validateDemoReference({ ...base, warrantyStatus: 'Verified', demoPolicyId: 'sulina-academic-demo-v1', demoFields: ['warrantyStatus'] }), /unresolved/);
  assert.throws(() => validateDemoReference({ ...base, demoFields: ['warrantyStatus', 'warrantyStatus'] }), /unique/);
  assert.deepEqual(resolveCatalogField(base, 'warrantyStatus'), { value: null, provenance: 'unresolved' });
});
