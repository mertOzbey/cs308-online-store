import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { normalizeEmail } from './users.js';

export const protectedFields = {
  User: { name: 200, taxId: 100, homeAddress: 1000 },
  Order: { customerName: 200, customerEmail: 254, deliveryAddress: 1000 },
  NotificationOutbox: { recipient: 254, payload: null },
  SupportMessage: { body: 4000 },
  SupportAttachment: { fingerprint: 64, content: null },
  SupportCart: { items: null },
};

export function fieldKeys(env = process.env) {
  const keys = new Map();
  const index = env.EMAIL_INDEX_KEY;
  const invalid = () => { throw new Error('Invalid or missing field protection keys.'); };
  if (!/^[a-f0-9]{64}$/.test(index)) invalid();
  for (const entry of (env.FIELD_KEYS || '').split(',')) {
    const match = /^(v[1-9][0-9]{0,5}):([a-f0-9]{64})$/.exec(entry);
    if (!match || keys.has(match[1]) || match[2] === index) invalid();
    keys.set(match[1], Buffer.from(match[2], 'hex'));
  }
  return { keys, active: keys.keys().next().value, index: Buffer.from(index, 'hex') };
}

export function lookup(email, config) {
  return createHmac('sha256', config.index).update(normalizeEmail(email)).digest('hex') + '@lookup.invalid';
}

function seal(label, value, { keys, active }) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys.get(active), iv);
  cipher.setAAD(Buffer.from(active + ':' + label));
  const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return ['enc', active, iv.toString('base64url'), body.toString('base64url'),
    cipher.getAuthTag().toString('base64url')].join(':');
}

function open(label, value, { keys }) {
  try {
    const [prefix, version, ...parts] = value.split(':');
    if (prefix !== 'enc' || parts.length !== 3) throw new Error();
    const [iv, body, tag] = parts.map(part => Buffer.from(part, 'base64url'));
    if (iv.length !== 12 || tag.length !== 16) throw new Error();
    const cipher = createDecipheriv('aes-256-gcm', keys.get(version), iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(version + ':' + label));
    cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(body), cipher.final()]).toString());
  } catch {
    throw new Error('Protected record could not be authenticated.');
  }
}

export function protect(model, input, config) {
  const data = { ...input };
  if (model === 'User' && 'email' in data) {
    if (normalizeEmail(data.email) !== data.email) throw new Error('Expected canonical email.');
    data.emailCipher = seal('User.email', data.email, config);
    data.email = lookup(data.email, config);
  }
  for (const [field, limit] of Object.entries(protectedFields[model] ?? {})) {
    if (!(field in data)) continue;
    const value = data[field];
    // The message service permits an empty string only with a validated file.
    const fileOnly = model === 'SupportMessage' && value === '';
    if (limit && !fileOnly && (typeof value !== 'string' || !value.trim() || value.includes('\0') ||
        !value.isWellFormed() || [...value].length > limit)) throw new Error('Invalid protected field.');
    data[field] = seal(model + '.' + field, value, config);
  }
  return data;
}

// Relations in the current schema that point to protected records.
const relations = { user: 'User', customer: 'User', decidedBy: 'User', receivedBy: 'User',
  order: 'Order', orders: 'Order', agent: 'User', messages: 'SupportMessage',
  attachment: 'SupportAttachment', cart: 'SupportCart', message: 'SupportMessage' };

// Protect against writes hidden below e.g. product -> favorites -> customer.
function rejectNestedWrites(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data)) return data.forEach(rejectNestedWrites);
  for (const [name, relation] of Object.entries(data)) {
    if (!relation || typeof relation !== 'object' || name === 'payload') continue;
    if (Object.hasOwn(relations, name) && Object.keys(relation).some(
      op => /^(create|update|upsert|connectOrCreate)/.test(op))) {
      throw new Error('Write protected records through their own model.');
    }
    if (Object.getPrototypeOf(relation) === Object.prototype || Array.isArray(relation)) {
      rejectNestedWrites(relation);
    }
  }
}

function selectCipher(model, args) {
  if (!args || typeof args !== 'object') return;
  if (model === 'User' && args.select?.email === true) {
    args.select = { ...args.select, emailCipher: true };
  }
  for (const [key, child] of Object.entries(args.select ?? args.include ?? {})) {
    selectCipher(relations[key], child);
  }
}

export function reveal(model, row, config) {
  if (Array.isArray(row)) return row.map(item => reveal(model, item, config));
  if (!row || Object.getPrototypeOf(row) !== Object.prototype) return row;
  if (model === 'User') {
    if (typeof row.email === 'string') {
      const email = open('User.email', row.emailCipher, config);
      if (lookup(email, config) !== row.email) throw new Error('Email index mismatch.');
      row.email = email;
    }
    delete row.emailCipher;
  }
  for (const [field, value] of Object.entries(row)) {
    if (Object.hasOwn(protectedFields[model] ?? {}, field)) {
      row[field] = open(model + '.' + field, value, config);
    } else if (value && typeof value === 'object') {
      row[field] = reveal(relations[field], value, config);
    }
  }
  return row;
}

export function privateClient(client, config) {
  return client.$extends({ query: { $allModels: {
    async $allOperations({ model, args, query }) {
      if (model === 'User' && args.where?.email !== undefined) {
        args.where = { ...args.where, email: lookup(args.where.email, config) };
      }
      for (const slot of ['data', 'create', 'update']) {
        if (!args[slot]) continue;
        const convert = input => {
          rejectNestedWrites(input);
          if (model === 'User' && 'emailCipher' in input) throw new Error('Reserved storage field.');
          return protect(model, input, config);
        };
        args[slot] = Array.isArray(args[slot]) ? args[slot].map(convert) : convert(args[slot]);
      }
      selectCipher(model, args);
      return reveal(model, await query(args), config);
    },
  } } });
}
