import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { parseUpload } from '../src/supportUpload.js';
import { media } from './fixtures/supportMedia.js';

const key = randomUUID();
const file = new File([media.png.bytes], 'private.png', { type: 'image/png' });

async function parse(change = () => {}) {
  const form = new FormData();
  form.set('clientMessageId', key);
  form.set('file', file);
  change(form);
  const response = new Response(form);
  return parseUpload(Buffer.from(await response.arrayBuffer()), response.headers.get('content-type'));
}

test('multipart accepts a single file with or without a caption and fingerprints the original name', async () => {
  const { input, attachment } = await parse();
  assert.deepEqual(input, { clientMessageId: key, body: '' });
  assert.deepEqual(Buffer.from(attachment.content, 'base64'), media.png.bytes);
  assert.ok(!JSON.stringify(attachment).includes(file.name));
  const captioned = await parse(form => form.set('body', 'A question'));
  assert.equal(captioned.input.body, 'A question');
  assert.equal(captioned.attachment.fingerprint, attachment.fingerprint);
  const renamed = await parse(form => form.set('file', file, 'renamed.png'));
  assert.notEqual(renamed.attachment.fingerprint, attachment.fingerprint);
});

test('multipart rejects truncated requests, absent, duplicate and forged fields and unsafe names', async () => {
  await assert.rejects(parseUpload(Buffer.from('--x\r\n'), 'multipart/form-data; boundary=x'), { status: 400 });
  for (const change of [
    form => form.delete('clientMessageId'), form => form.set('file', 'text'),
    form => form.append('file', file), form => form.append('clientMessageId', key),
    form => form.set('sender', 'agent'), form => form.set('body', file),
    form => form.set('file', file, '../private.png'), form => form.set('file', new File([], 'empty.png')),
    form => { for (let i = 0; i < 10; i++) form.append('body', 'extra'); },
  ]) await assert.rejects(parse(change), { status: 400 });
});
