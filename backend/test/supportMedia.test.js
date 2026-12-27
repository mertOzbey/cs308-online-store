import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSupportMedia } from '../src/supportMedia.js';
import { media } from './fixtures/supportMedia.js';

function rejected({ bytes, contentType, name }) {
  assert.throws(() => validateSupportMedia(bytes, contentType, name), {
    status: 415, code: 'INVALID_ATTACHMENT_TYPE',
  });
}

for (const file of Object.values(media)) {
  const { bytes, contentType, name } = file;
  test('support validates type, extension and structure of ' + name, () => {
    validateSupportMedia(bytes, contentType, name);
    rejected({ ...file, name: 'sample.html' });
    rejected({ ...file, contentType: 'application/octet-stream' });
    rejected({ ...file, bytes: Buffer.from('<html>') });
    rejected({ ...file, bytes: bytes.subarray(0, Math.floor(bytes.length / 2)) });
    rejected({ ...file, bytes: Buffer.concat([bytes, Buffer.from('<html>')]) });
    for (const other of Object.values(media)) {
      if (file !== other) rejected({ ...file, bytes: other.bytes });
    }
  });
}

test('support rejects damaged headers and missing media structures', () => {
  validateSupportMedia(media.jpg.bytes, 'image/jpeg', 'still.JPEG');
  for (const [file, marker, replacement] of [
    [media.pdf, 'startxref', 'badref'],
    [media.png, 'IDAT', 'IDAt'],
    [media.jpg, Buffer.from('ffda', 'hex'), Buffer.from('fffe', 'hex')],
    [media.mp4, 'vide', 'soun'],
    [media.mp4, 'avcC', 'hvcC'],
    [media.mp4, 'mdat', 'free'],
  ]) {
    const bytes = Buffer.from(file.bytes);
    const offset = bytes.indexOf(marker);
    assert.ok(offset >= 0);
    Buffer.from(replacement).copy(bytes, offset);
    rejected({ ...file, bytes });
  }
});
