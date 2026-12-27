import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { failSupport, supportUuid } from './supportService.js';
import { validateSupportMedia } from './supportMedia.js';

const maxFile = 5 * 1024 * 1024;
const readBody = promisify(express.raw({
  type: 'multipart/form-data', limit: maxFile + 32768, inflate: false,
}));
const invalid = () => failSupport(400, 'INVALID_UPLOAD', 'Send a message key, one file and an optional caption.');

export async function parseUpload(bytes, type) {
  const match = /^multipart\/form-data\s*;\s*boundary=(?:"([\w'()+,.\/=:?-]{1,70})"|([\w-]{1,70}))\s*$/i.exec(type);
  if (!match || !Buffer.isBuffer(bytes)) invalid();
  // Bound the number of parts before Node allocates any File or string objects.
  const delimiter = Buffer.from('--' + (match[1] ?? match[2]));
  let count = 0;
  for (let i = bytes.indexOf(delimiter); i >= 0; i = bytes.indexOf(delimiter, i + delimiter.length)) {
    if (++count > 4) invalid();
  }
  let data;
  try {
    data = await new Response(bytes, { headers: { 'Content-Type': type } }).formData();
  } catch {
    invalid();
  }
  const fields = [...data.keys()];
  if (new Set(fields).size !== fields.length ||
      fields.some(key => !['clientMessageId', 'body', 'file'].includes(key))) invalid();
  const clientMessageId = supportUuid(data.get('clientMessageId'));
  const body = data.get('body') ?? '';
  const file = data.get('file');
  if (typeof body !== 'string' || !(file instanceof File) || !file.size ||
      !file.name || file.name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(file.name)) invalid();
  if (file.size > maxFile) failSupport(413, 'FILE_TOO_LARGE', 'Attachments cannot exceed 5 MiB.');
  const buffer = Buffer.from(await file.arrayBuffer());
  validateSupportMedia(buffer, file.type, file.name);
  // Include the submitted name in replay comparisons without retaining or displaying it.
  const fingerprint = createHash('sha256').update(JSON.stringify([file.name, file.type])).update(buffer).digest('hex');
  return {
    input: { clientMessageId, body },
    attachment: { contentType: file.type, size: buffer.length, fingerprint, content: buffer.toString('base64') },
  };
}

// Acquire a slot after authorization. Keep it through the database write so
// slow commits cannot leave an unbounded queue of in-memory attachments.
export function createUploadHandler() {
  const active = new Map();
  let total = 0;
  return async (req, res, send) => {
    const key = req.support.rateKey;
    if (total >= 4 || active.get(key) >= 2) {
      failSupport(429, 'UPLOAD_BUSY', 'Too many uploads in progress. Try again later.');
    }
    total++;
    active.set(key, (active.get(key) ?? 0) + 1);
    try {
      try {
        await readBody(req, res);
      } catch (error) {
        if (error.status === 413) failSupport(413, 'UPLOAD_TOO_LARGE', 'Multipart request is too large.');
        if (error.status === 415) failSupport(415, 'INVALID_ENCODING', 'Send an uncompressed upload.');
        invalid();
      }
      const upload = await parseUpload(req.body, req.get('Content-Type'));
      if (!res.destroyed) await send(upload);
    } finally {
      total--;
      const remaining = active.get(key) - 1;
      if (remaining) active.set(key, remaining);
      else active.delete(key);
    }
  };
}
