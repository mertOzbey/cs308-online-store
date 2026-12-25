import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fieldKeys, lookup, protect, reveal } from '../src/privateFields.js';
import { getSyntheticTestCard } from '../src/mockBankAdapter.js';

const key = () => randomBytes(32).toString('hex');
const env = { FIELD_KEYS: 'v1:' + key(), EMAIL_INDEX_KEY: key() };
const config = fieldKeys(env);

test('missing, duplicate, reused and malformed keys fail closed', () => {
  for (const value of ['', 'v1:bad', 'v1:' + env.EMAIL_INDEX_KEY, env.FIELD_KEYS + ',' + env.FIELD_KEYS]) {
    assert.throws(() => fieldKeys({ ...env, FIELD_KEYS: value }), /Invalid/);
  }
  assert.throws(() => fieldKeys({}), /Invalid/);
});

test('lookup is canonical and independent of encryption key rotation', () => {
  const next = fieldKeys({ ...env, FIELD_KEYS: 'v2:' + key() + ',' + env.FIELD_KEYS });
  const user = { name: 'Test', email: 'example@example.test' };
  const stored = protect('User', user, config);
  assert.equal(stored.email, lookup(' EXAMPLE@example.test ', next));
  assert.notEqual(stored.name, protect('User', user, config).name);
  assert.deepEqual(reveal('User', stored, next), user);
});

test('field substitution, altered ciphertext and retired keys are rejected', () => {
  const { name } = protect('User', { name: 'Synthetic' }, config);
  assert.throws(() => reveal('User', { taxId: name }, config));
  assert.throws(() => reveal('User', { name: name.slice(0, -4) }, config));
  assert.throws(() => reveal('User', { name }, fieldKeys({ ...env, FIELD_KEYS: 'v2:' + key() })));
});

test('only explicit string mock tokens may select a card', () => {
  for (const token of [null, '', ['mock_approve'], 'constructor', '__proto__', { cvv: 'demo' }]) {
    assert.throws(() => getSyntheticTestCard(token), /Unsupported/);
  }
});
