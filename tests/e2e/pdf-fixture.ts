// Small, well-formed PDFs for the PDF tests (pdf-frame.spec.ts, pdf-preview.spec.ts), made here so
// every byte is known: each page is a black square on white and one line of Helvetica (a standard
// font, not embedded, so pdf.js draws it with a system font and fetches nothing), and the first
// page carries a link annotation to `link`, which must never become a live link.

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
