import policy from '../prisma/catalog-metadata/demo-policy.json' with { type: 'json' };

export const metadataFields = ['warrantyStatus', 'distributorInformation'];

export function validateDemoReference(row) {
  const fields = row.demoFields ?? [];
  if (!Array.isArray(fields) || new Set(fields).size !== fields.length ||
      fields.some(field => !metadataFields.includes(field) || row[field] !== null)) {
    throw new Error('Demo fields must be unique, known and unresolved in research: ' + row.serialNumber);
  }
  if ((fields.length || row.demoPolicyId) && row.demoPolicyId !== policy.id) {
    throw new Error('Unknown demo policy: ' + row.serialNumber);
  }
  for (const field of fields) {
    if (!policy.values[field]?.startsWith('DEMO - ') || !policy.scope || !policy.documentation) {
      throw new Error('Demo policy must be explicitly labelled and documented.');
    }
  }
}

export function resolveCatalogField(row, field) {
  if (!metadataFields.includes(field)) throw new Error('Unknown metadata field.');
  validateDemoReference(row);
  if (row[field] !== null) return { value: row[field], provenance: 'verified' };
  if (row.demoFields?.includes(field)) return { value: policy.values[field], provenance: 'demo' };
  return { value: null, provenance: 'unresolved' };
}
