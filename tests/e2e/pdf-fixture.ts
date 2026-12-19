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
  /**
   * End each page with a small red square (MARK_RGB), its last drawing operator: a page that shows
   * it was drawn to its end, not only begun (issue 131).
   */
  mark = false,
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
    const last = mark ? ' 1 0 0 rg 184 184 12 12 re f' : '';
    const text = `0 0 0 rg 20 60 160 120 re f${extra} BT /F1 18 Tf 20 30 Td (Page ${n}) Tj ET${last}`;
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

/** The web address the linked PDF's first link goes to: never a real site (RFC 2606 .invalid). */
/** The colour of makePdf's final mark, pure red. */
export const MARK_RGB = [255, 0, 0] as const;

export const LINKED_HTTPS = 'https://example.invalid/';
/** Its other web links: none of them may ever become a request or a prompt. */
export const LINKED_REFUSED = [
  'http://example.invalid/insecure',
  'javascript:alert(document.domain)',
  'data:text/html,<script>alert(1)</script>',
] as const;

/**
 * A four-page, letter-sized PDF with links (issue 127): on page 1, one line of blue text per link,
 * each under a link annotation: LINKED_HTTPS; page 3 (an explicit destination); page 4 (a named
 * one, from the catalog's /Dests); then each of LINKED_REFUSED. Pages 2 to 4 say their number and
 * carry a black square. Helvetica, not embedded, as makePdf.
 *
 * With `malformedFirst`, page 1's first link annotations are malformed, ahead of the rest: a URI
 * that is not a valid address (a port past 65535), a URI that is a number, and a destination
 * that names an object that is not a page. Without it the bytes are exactly as recorded in the
 * transcript client-preview-pdf-links.
 */
export function makeLinkedPdf({ malformedFirst = false } = {}): Uint8Array {
  const PAGES = 4;
  // Objects: 1 catalog, 2 page tree, 3 font, then per page its page object and content stream,
  // then the annotations.
  const pageId = (n: number) => 4 + (n - 1) * 2;
  const contentId = (n: number) => pageId(n) + 1;
  const firstAnnot = 4 + PAGES * 2;
  const pdfText = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const lines: { readonly text: string; readonly action: string }[] = [
    { text: LINKED_HTTPS, action: `/A << /S /URI /URI (${pdfText(LINKED_HTTPS)}) >>` },
    { text: 'Go to page 3', action: `/Dest [${pageId(3)} 0 R /Fit]` },
    { text: 'Go to page 4 (by name)', action: '/Dest /four' },
    ...LINKED_REFUSED.map((url) => ({
      text: url,
      action: `/A << /S /URI /URI (${pdfText(url)}) >>`,
    })),
  ];
  const objects = new Map<number, string>();
  objects.set(1, `<< /Type /Catalog /Pages 2 0 R /Dests << /four [${pageId(4)} 0 R /Fit] >> >>`);
  objects.set(
    2,
    `<< /Type /Pages /Kids [${Array.from({ length: PAGES }, (_, i) => `${pageId(i + 1)} 0 R`).join(' ')}] /Count ${PAGES} >>`,
  );
  objects.set(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const annots: number[] = [];
  let first = 'BT /F1 28 Tf 72 712 Td (Links in a PDF) Tj ET 0 0 0.75 rg';
  lines.forEach((line, i) => {
    const y = 660 - i * 40;
    first += ` BT /F1 16 Tf 72 ${y} Td (${pdfText(line.text)}) Tj ET`;
    const id = firstAnnot + i;
    annots.push(id);
    objects.set(
      id,
      `<< /Type /Annot /Subtype /Link /Rect [68 ${y - 8} 420 ${y + 20}] /Border [0 0 0] ${line.action} >>`,
    );
  });
  if (malformedFirst) {
    const bad = [
      '/A << /S /URI /URI (https://example.invalid:99999/) >>',
      '/A << /S /URI /URI 42 >>',
      '/Dest [3 0 R /Fit]',
    ];
    const ids = bad.map((action, i) => {
      const id = firstAnnot + lines.length + i;
      objects.set(
        id,
        `<< /Type /Annot /Subtype /Link /Rect [68 ${100 + i * 40} 420 ${128 + i * 40}] /Border [0 0 0] ${action} >>`,
      );
      return id;
    });
    annots.unshift(...ids);
  }
  for (let n = 1; n <= PAGES; n++) {
    const text =
      n === 1 ? first : `0 0 0 rg 72 300 300 300 re f BT /F1 28 Tf 72 712 Td (Page ${n}) Tj ET`;
    objects.set(contentId(n), `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    objects.set(
      pageId(n),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId(n)} 0 R${n === 1 ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''} >>`,
    );
  }
  const count = objects.size;
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  for (let id = 1; id <= count; id++) {
    offsets.push(out.length);
    out += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${count + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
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

/**
 * One page `width` by `height` points with a black square at its top: a plain shape, quick to draw,
 * for a page whose canvas would be larger on one side than every engine draws (issue 131).
 */
export function makeShapedPdf(width: number, height: number): Uint8Array {
  return onePage(`0 0 0 rg 0 ${height - width} ${width} ${width} re f`, width, height);
}

/** One `width` x `height` page (200 x 200) whose content stream is `content`, Flate-compressed. */
function onePage(content: string, width = 200, height = 200): Uint8Array {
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
  push(
    head(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R >>`),
  );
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
