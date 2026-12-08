// Builds a PDF from the note's pages (each page is a high-resolution picture).
import { renderPage, lastUsedPage } from './ink.js';

export async function makePdf(doc) {
  const images = [];
  const last = lastUsedPage(doc);
  for (let i = 0; i <= last; i++) {
    const c = renderPage(doc, i, 1654);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    images.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height });
  }
  return buildPdf(images);
}

function buildPdf(images) {
  const enc = new TextEncoder();
  const chunks = [], offsets = [];
  let len = 0;
  const push = (d) => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); len += b.length; };
  const obj = (n, parts) => { offsets[n] = len; push(`${n} 0 obj\n`); parts.forEach(push); push('\nendobj\n'); };
  const PW = 595.28;
  push('%PDF-1.4\n');
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`]);
  images.forEach((im, i) => {
    const p = 3 + i * 3, ph = (PW * im.h / im.w).toFixed(2);
    obj(p, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${ph}] /Resources << /XObject << /Im${i} ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`]);
    const cs = `q ${PW} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    obj(p + 1, [`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`]);
    obj(p + 2, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, '\nendstream']);
  });
  const xref = len, total = 3 + images.length * 3;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let k = 1; k < total; k++) push(String(offsets[k]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
