import { crc32 } from 'node:zlib';
import { failSupport } from './supportService.js';

// Check container structure without rendering, inflating or executing untrusted content.
function isPdf(bytes) {
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.toString('latin1', 0, 10))) return false;
  const footer = /startxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(bytes.subarray(-1024).toString('latin1'));
  if (!footer || !bytes.includes('endobj')) return false;
  const offset = Number(footer[1]);
  const ref = bytes.toString('latin1', offset, offset + 1024);
  // Classic cross-reference table or a PDF 1.5+ cross-reference stream.
  return /^xref\s+\d+\s+\d+\s/.test(ref) ||
    (/^\d+\s+\d+\s+obj\s*<</.test(ref) && /\/Type\s*\/XRef\b/.test(ref));
}

function isPng(bytes) {
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') return false;
  let compressed = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(i);
    const tag = bytes.toString('latin1', i + 4, i + 8);
    const end = i + 8 + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) return false;
    if (i === 8 && (tag !== 'IHDR' || size !== 13 || !bytes.readUInt32BE(i + 8) || !bytes.readUInt32BE(i + 12))) return false;
    if (tag === 'IDAT') compressed += size;
    if (tag === 'IEND') return size === 0 && compressed > 0 && end + 4 === bytes.length;
    i = end + 4;
  }
  return false;
}

function isJpeg(bytes) {
  if (bytes.toString('hex', 0, 2) !== 'ffd8' || bytes.subarray(-2).toString('hex') !== 'ffd9') return false;
  let frame = false;
  for (let i = 2; i + 4 <= bytes.length;) {
    if (bytes[i++] !== 0xff) return false;
    while (bytes[i] === 0xff) i++;
    if (i + 3 > bytes.length) return false;
    const marker = bytes[i++];
    const size = bytes.readUInt16BE(i);
    if (size < 2 || i + size > bytes.length - 2) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      frame = size >= 11 && bytes.readUInt16BE(i + 3) > 0 && bytes.readUInt16BE(i + 5) > 0;
    }
    // Start of scan must follow a frame and have compressed data before EOI.
    if (marker === 0xda) return frame && size >= 8 && i + size < bytes.length - 2;
    i += size;
  }
  return false;
}

// Walk just the expected MP4 hierarchy. Never descend based on arbitrary box names.
function boxes(bytes) {
  const list = [];
  for (let i = 0; bytes && i < bytes.length;) {
    if (i + 8 > bytes.length || list.length >= 1024) return [];
    const size = bytes.readUInt32BE(i);
    if (size < 8 || i + size > bytes.length) return [];
    list.push({ type: bytes.toString('latin1', i + 4, i + 8), data: bytes.subarray(i + 8, i + size) });
    i += size;
  }
  return list;
}

const child = (bytes, type) => boxes(bytes).find(box => box.type === type)?.data;

function isVideoTrack(track) {
  const media = child(track, 'mdia');
  if (child(media, 'hdlr')?.toString('latin1', 8, 12) !== 'vide') return false;
  const table = child(child(media, 'minf'), 'stbl');
  const descriptions = child(table, 'stsd');
  // Skip the sample description header and the fixed VisualSampleEntry fields.
  return boxes(descriptions?.subarray(8)).some(({ type, data }) => {
    if (!['avc1', 'avc3'].includes(type) || data.length < 78) return false;
    const config = child(data.subarray(78), 'avcC');
    return data.readUInt16BE(24) && data.readUInt16BE(26) && config?.length >= 7 && config[0] === 1;
  });
}

function isMp4(bytes) {
  const parts = boxes(bytes);
  const first = parts[0];
  return first?.type === 'ftyp' && first.data.length >= 8 &&
    /^(?:isom|iso[2-9]|mp4[12]|avc1|dash)$/.test(first.data.toString('latin1', 0, 4)) &&
    parts.some(box => box.type === 'mdat' && box.data.length > 4) &&
    boxes(parts.find(box => box.type === 'moov')?.data)
      .some(box => box.type === 'trak' && isVideoTrack(box.data));
}

const formats = new Map([
  ['application/pdf', [/\.pdf$/i, isPdf]],
  ['image/png', [/\.png$/i, isPng]],
  ['image/jpeg', [/\.jpe?g$/i, isJpeg]],
  ['video/mp4', [/\.mp4$/i, isMp4]],
]);

export function validateSupportMedia(bytes, contentType, name) {
  const format = formats.get(contentType);
  if (!format || typeof name !== 'string' || !format[0].test(name) || !Buffer.isBuffer(bytes) || !format[1](bytes)) {
    failSupport(415, 'INVALID_ATTACHMENT_TYPE', 'Provide a PDF, JPEG, PNG or H.264 MP4 with matching type and extension.');
  }
}
