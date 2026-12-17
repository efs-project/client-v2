// Small, well-formed PDFs for the PDF tests (pdf-frame.spec.ts, pdf-preview.spec.ts), made here so
// every byte is known: each page is a black square on white and one line of Helvetica (a standard
// font, not embedded, so pdf.js draws it with a system font and fetches nothing), and the first
// page carries a link annotation to `link`, which must never become a live link.

import { deflateSync } from 'node:zlib';

const LATIN1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

export function makePdf(
  pages: number,
  link = 'https://elsewhere.example/from-pdf',
  /** Extra small filled squares per page, so a page takes a while to draw. */
  squares = 0,
): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const catalog = add(''); // 1, filled below
  const tree = add(''); // 2, filled below
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const annot = add(
    `<< /Type /Annot /Subtype /Link /Rect [20 20 180 180] /Border [0 0 0] /A << /S /URI /URI (${link}) >> >>`,
  );
  const kids: number[] = [];
  for (let n = 1; n <= pages; n++) {
    let extra = '';
    for (let i = 0; i < squares; i++) extra += ` ${(i * 7) % 190} ${(i * 13) % 190} 1 1 re f`;
    const text = `0 0 0 rg 20 60 160 120 re f${extra} BT /F1 18 Tf 20 30 Td (Page ${n}) Tj ET`;
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R${n === 1 ? ` /Annots [${annot} 0 R]` : ''} >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages} >>`;
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return LATIN1(out);
}

/**
 * A one-page PDF whose content stream holds `commands` unknown operators (`zz`: each one read,
 * looked up and skipped by pdf.js, so nothing is drawn for it), then one black square: slow to
 * PARSE, quick to draw. Flate-compressed, so the file stays small (about 1 KB per million) while the
 * parser reads every one (issue 131).
 */
export function makeSlowParsePdf(commands: number): Uint8Array {
  return onePage(`${'zz '.repeat(commands)}\n0 0 0 rg 20 60 160 120 re f`);
}

/**
 * A one-page PDF that is slow to DRAW: `fills` small rectangles each filled by itself (as many
 * canvas calls; pdf.js runs them a slice at a time), in a block of 1,000 places repeated so the
 * file stays small; or, with `dashes`, one stroke of `fills` curves with a tiny dash pattern (one
 * canvas call that can't be split).
 */
export function makeSlowDrawPdf(fills: number, dashes = false): Uint8Array {
  if (dashes) {
    const curves: string[] = ['0 0 0 RG 0.2 w [0.05 0.05] 0 d 0 0 m'];
    for (let i = 0; i < fills; i++) {
      const y = ((i * 37) % 200).toFixed(0);
      curves.push(`50 ${y} 150 ${200 - Number(y)} 200 ${y} c 0 ${y} m`);
    }
    return onePage(`${curves.join(' ')} S`);
  }
  const block: string[] = [];
  for (let i = 0; i < 1000; i++) block.push(`${(i % 40) * 5} ${Math.floor(i / 40) * 8} 4 6 re f`);
  const one = block.join(' ');
  const parts = ['0 0 0 rg'];
  for (let n = 0; n < fills; n += 1000) parts.push(one);
  return onePage(parts.join(' '));
}

/** One 200 x 200 page whose content stream is `content`, Flate-compressed. */
function onePage(content: string): Uint8Array {
  const stream = deflateSync(Buffer.from(content, 'latin1'), { level: 9 });
  const head = (n: number, body: string) => `${n} 0 obj\n${body}\nendobj\n`;
  const parts: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    parts.push(part);
    length += typeof part === 'string' ? part.length : part.length;
  };
  push('%PDF-1.4\n%âãÏÓ\n');
  offsets.push(length);
  push(head(1, '<< /Type /Catalog /Pages 2 0 R >>'));
  offsets.push(length);
  push(head(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  offsets.push(length);
  push(head(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>'));
  offsets.push(length);
  push(`4 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`);
  push(stream);
  push('\nendstream\nendobj\n');
  const xref = length;
  push(`xref\n0 5\n0000000000 65535 f \n`);
  for (const at of offsets) push(`${String(at).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    const bytes = typeof part === 'string' ? LATIN1(part) : part;
    out.set(bytes, at);
    at += bytes.length;
  }
  return out;
}
