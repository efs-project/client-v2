import { describe, expect, it } from 'vitest';
import { withPlayerFrameSrc } from '../../../../../tools/serve/player-frame.ts';
import { CSP } from '../../../vite.config.ts';
import {
  isPdfFailed,
  isPdfReady,
  PDF_FRAME_FILE,
  PDF_SANDBOX,
  pdfMessage,
  pdfPageCount,
  pdfPlace,
} from './pdf-model.ts';

const page = { origin: 'https://efs.example', baseUri: 'https://efs.example/ipfs/cid/x/' };
const policyOf = (html: string) => html.match(/content="([^"]*)"/)?.[1] ?? '';
const meta = (p: string) => `<meta http-equiv="Content-Security-Policy" content="${p}" />`;

describe('where the PDF page is framed from', () => {
  it("with no player: the page's own address, beside index.html, under the build's policy", () => {
    expect(pdfPlace(undefined, { ...page, policy: CSP })).toEqual({
      status: 'ready',
      origin: 'https://efs.example',
      url: `https://efs.example/ipfs/cid/x/${PDF_FRAME_FILE}`,
    });
  });
  it('with the player on "self": the same, under the unchanged policy', () => {
    const policy = policyOf(withPlayerFrameSrc(meta(CSP), 'self'));
    expect(pdfPlace('self', { ...page, policy })).toMatchObject({
      status: 'ready',
      url: 'https://efs.example/ipfs/cid/x/pdf.html',
    });
  });
  it("with the player on another origin: that origin, the page's path, under the bake's policy", () => {
    const policy = policyOf(withPlayerFrameSrc(meta(CSP), 'https://play.example'));
    expect(pdfPlace('https://play.example', { ...page, policy })).toEqual({
      status: 'ready',
      origin: 'https://play.example',
      url: 'https://play.example/ipfs/cid/x/pdf.html',
    });
    // That policy no longer names 'self': the page's own address can't be framed there.
    expect(pdfPlace(undefined, { ...page, policy }).status).toBe('not-allowed');
  });
  it('a policy that names neither: not-allowed (the could-not-show line), never a blank frame', () => {
    expect(pdfPlace(undefined, { ...page, policy: 'frame-src blob:' }).status).toBe('not-allowed');
    expect(pdfPlace(undefined, { ...page, policy: "frame-src 'none'" }).status).toBe('not-allowed');
    // The page's own origin written out is refused, as for the player.
    expect(pdfPlace('https://efs.example', { ...page, policy: CSP }).status).toBe('own-origin');
  });
  it('the sandbox is scripts alone', () => {
    expect(PDF_SANDBOX).toBe('allow-scripts');
  });
});

describe('messages', () => {
  it('takes only its own message types, and a page count that is a whole number of at least one', () => {
    expect(isPdfReady({ type: 'efs-pdf-ready' })).toBe(true);
    expect(isPdfReady({ type: 'efs-player-ready' })).toBe(false);
    expect(isPdfReady('efs-pdf-ready')).toBe(false);
    expect(isPdfReady(null)).toBe(false);
    expect(isPdfFailed({ type: 'efs-pdf-failed' })).toBe(true);
    expect(pdfPageCount({ type: 'efs-pdf-pages', count: 3 })).toBe(3);
    for (const count of [0, -1, 1.5, Number.NaN, 2 ** 60, '3', undefined]) {
      expect(pdfPageCount({ type: 'efs-pdf-pages', count })).toBeUndefined();
    }
    expect(pdfPageCount({ type: 'efs-pdf-ready', count: 3 })).toBeUndefined();
  });
  it('hands a copy of the verified bytes (transferred), never the bytes the app keeps', () => {
    const verified = new TextEncoder().encode('%PDF-1.4\n');
    const lib = new Blob(['lib'], { type: 'text/javascript' });
    const worker = new Blob(['worker'], { type: 'text/javascript' });
    const { message, transfer } = pdfMessage({ lib, worker }, verified, 'PDF pages');
    expect(message).toMatchObject({ type: 'efs-pdf', lib, worker, label: 'PDF pages' });
    expect(transfer).toEqual([message.bytes]);
    expect(message.bytes).not.toBe(verified.buffer);
    expect(new Uint8Array(message.bytes)).toEqual(verified);
    // Transferring the copy leaves the app's own bytes whole (Save a copy still has them).
    structuredClone(message.bytes, { transfer });
    expect(verified.byteLength).toBe(9);
  });
});
