import { isDeepStrictEqual } from 'node:util';
import { fieldKeys, protect, protectedFields, reveal } from './privateFields.js';

// Run offline. Never log field values, SQL errors, ids or key material.
export async function migratePrivateFields(raw, mode = '--dry-run', config = fieldKeys()) {
  if (!['--dry-run', '--apply', '--verify'].includes(mode)) throw new Error('Invalid migration mode.');
  return raw.$transaction(async tx => {
    const summary = {};
    for (const [model, fields] of Object.entries(protectedFields)) {
      const store = tx[model[0].toLowerCase() + model.slice(1)];
      const names = Object.keys(fields);
      if (model === 'User') names.push('email', 'emailCipher');
      // Rotating keys must preserve the time of the customer's last cart sync.
      if (model === 'SupportCart') names.push('updatedAt');
      const pk = model === 'SupportCart' ? 'conversationId' : 'id';
      // An encrypted file can be several MiB. Verify and rotate one at a time.
      const take = model === 'SupportAttachment' ? 1 : 100;
      const select = Object.fromEntries([pk, ...names].map(key => [key, true]));
      let last;
      const count = summary[model] = { checked: 0, pending: 0, written: 0 };
      for (;;) {
        const rows = await store.findMany({ select, orderBy: { [pk]: 'asc' }, take,
          where: last === undefined ? {} : { [pk]: { gt: last } } });
        if (!rows.length) break;
        for (const row of rows) {
          const { [pk]: id, ...data } = row;
          last = id;
          count.checked++;
          const marker = model === 'User' ? data.emailCipher : data[names[0]];
          const encrypted = typeof marker === 'string' && marker.startsWith('enc:');
          if (!encrypted && (data.emailCipher != null ||
              Object.values(data).some(value => typeof value === 'string' && value.startsWith('enc:')))) {
            throw new Error('Mixed protection state. Review the offline copy.');
          }
          const plain = encrypted ? reveal(model, { ...data }, config) : { ...data };
          delete plain.emailCipher;
          if (encrypted && marker.startsWith('enc:' + config.active + ':') &&
              Object.keys(fields).every(k => data[k].startsWith('enc:' + config.active + ':'))) continue;
          count.pending++;
          if (mode === '--verify') throw new Error('Backfill required.');
          const next = protect(model, plain, config);
          if (mode === '--apply') {
            const saved = await store.update({ where: { [pk]: id }, data: next, select });
            delete saved[pk];
            if (!isDeepStrictEqual(reveal(model, saved, config), plain)) throw new Error('Verification failed.');
            count.written++;
          }
        }
      }
    }
    return summary;
  }, { isolationLevel: 'Serializable', timeout: 120000 });
}
