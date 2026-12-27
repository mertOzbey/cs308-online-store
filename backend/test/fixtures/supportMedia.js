import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';

async function syntheticPdf() {
  const document = new PDFDocument({ info: { CreationDate: new Date(0) } });
  document.text('Attachment round trip');
  document.end();
  const chunks = [];
  for await (const chunk of document) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// Synthetic 64x48 canvas images and a six-frame MediaRecorder H.264 recording.
function sample(ext, contentType) {
  const name = 'sample.' + ext;
  const bytes = readFileSync(new URL('./support/' + name, import.meta.url));
  return { bytes, name, contentType };
}

export const media = {
  pdf: { bytes: await syntheticPdf(), name: 'sample.pdf', contentType: 'application/pdf' },
  jpg: sample('jpg', 'image/jpeg'),
  png: sample('png', 'image/png'),
  mp4: sample('mp4', 'video/mp4'),
};
