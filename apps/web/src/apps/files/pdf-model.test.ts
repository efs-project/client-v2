import { describe, expect, it, vi } from 'vitest';
import { withPlayerFrameSrc } from '../../../../../tools/serve/player-frame.ts';
import { CSP } from '../../../vite.config.ts';
import { loadTranslator } from '../../ui/i18n.ts';
import {
  answerDeadline,
  isPdfAnswer,
  isPdfFailed,
  isPdfReady,
  PDF_ANSWER_MS,
  PDF_FRAME_FILE,
  PDF_SANDBOX,
  pdfDrawsInWorker,
  pdfLinkAddress,
  pdfMessage,
  pdfPageCount,
  pdfPageLabel,
  pdfPlace,
  pdfSlow,
  type Timers,
  type Visibility,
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
  it('hands over only to a page that says it draws in a worker (issue 131): an older pdf.html says ready alone', () => {
    expect(pdfDrawsInWorker({ type: 'efs-pdf-ready', draws: 'worker' })).toBe(true);
    for (const data of [
      { type: 'efs-pdf-ready' },
      { type: 'efs-pdf-ready', draws: 'page' },
      { type: 'efs-pdf-ready', draws: true },
      { type: 'efs-pdf-ready', draws: ['worker'] },
      { type: 'efs-pdf-working', draws: 'worker' },
      'efs-pdf-ready',
      null,
    ])
      expect(pdfDrawsInWorker(data), JSON.stringify(data)).toBe(false);
  });
  it("reads a slow draw's flag, and nothing else", () => {
    expect(pdfSlow({ type: 'efs-pdf-slow', slow: true })).toBe(true);
    expect(pdfSlow({ type: 'efs-pdf-slow', slow: false })).toBe(false);
    for (const data of [
      { type: 'efs-pdf-slow' },
      { type: 'efs-pdf-slow', slow: 1 },
      { type: 'efs-pdf-slow', slow: 'true' },
      { type: 'efs-pdf-drawn', slow: true },
      null,
    ])
      expect(pdfSlow(data), JSON.stringify(data)).toBeUndefined();
  });
  it('hands a copy of the verified bytes (transferred), never the bytes the app keeps', () => {
    const verified = new TextEncoder().encode('%PDF-1.4\n');
    const lib = new Blob(['lib'], { type: 'text/javascript' });
    const worker = new Blob(['worker'], { type: 'text/javascript' });
    const renderer = new Blob(['renderer'], { type: 'text/javascript' });
    const { message, transfer } = pdfMessage(
      { lib, worker, renderer },
      verified,
      'PDF pages',
      ['Page ', ''],
      "This page couldn't be shown.",
    );
    expect(message).toMatchObject({
      type: 'efs-pdf',
      lib,
      worker,
      renderer,
      label: 'PDF pages',
      pageLabel: ['Page ', ''],
      pageFailed: "This page couldn't be shown.",
    });
    expect(transfer).toEqual([message.bytes]);
    expect(message.bytes).not.toBe(verified.buffer);
    expect(new Uint8Array(message.bytes)).toEqual(verified);
    // Transferring the copy leaves the app's own bytes whole (Save a copy still has them).
    structuredClone(message.bytes, { transfer });
    expect(verified.byteLength).toBe(9);
  });
});

describe("a link's address (issue 127)", () => {
  const link = (url: unknown) => ({ type: 'efs-pdf-link', url });
  it('takes an https: address, as the URL parser writes it: exactly what Open opens', () => {
    expect(pdfLinkAddress(link('https://example.invalid/'))).toBe('https://example.invalid/');
    expect(pdfLinkAddress(link('HTTPS://Example.INVALID'))).toBe('https://example.invalid/');
    expect(pdfLinkAddress(link('https://example.invalid/a b?q=1#top'))).toBe(
      'https://example.invalid/a%20b?q=1#top',
    );
    // A host in another script is shown as the browser would send it (punycode), never as letters
    // that could pass for another site's.
    expect(pdfLinkAddress(link('https://exаmple.com/'))).toBe('https://xn--exmple-4nf.com/');
    // Bidi controls can't reorder what is shown: the parser percent-encodes them.
    expect(pdfLinkAddress(link('https://example.invalid/\u202Egnp.exe'))).toBe(
      'https://example.invalid/%E2%80%AEgnp.exe',
    );
  });
  it('drops every other scheme, and an address with a user name or password', () => {
    for (const url of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'http://example.invalid/',
      'blob:https://example.invalid/x',
      'file:///etc/passwd',
      'ftp://example.invalid/',
      'mailto:a@example.invalid',
      'tel:+15555550100',
      'about:blank',
      'web3://0x1/',
      '//example.invalid/',
      '/relative',
      'https:',
      'https://',
      '',
      'https://user@example.invalid/',
      'https://user:pass@example.invalid/',
      'https://:pass@example.invalid/',
    ]) {
      expect(pdfLinkAddress(link(url)), url).toBeUndefined();
    }
  });
  it('a malformed address is undefined, never a throw, and needs no URL.parse (above the floor)', () => {
    const malformed = [
      'https://[::1',
      'https://example.invalid:99999/',
      'https://%zz/',
      'https://\u0000/',
      'not a url at all',
    ];
    for (const url of malformed) {
      expect(() => pdfLinkAddress(link(url)), url).not.toThrow();
      expect(pdfLinkAddress(link(url)), url).toBeUndefined();
    }
    // As on a floor browser (Safari 17.4, Chrome 120, Firefox 124): no URL.parse at all.
    const statics = URL as unknown as { parse?: unknown };
    const parse = statics.parse;
    delete statics.parse;
    try {
      expect(pdfLinkAddress(link('https://example.invalid/'))).toBe('https://example.invalid/');
      for (const url of malformed) expect(pdfLinkAddress(link(url)), url).toBeUndefined();
    } finally {
      statics.parse = parse;
    }
  });
  it('takes only its own message, with a string address', () => {
    for (const url of [undefined, null, 1, ['https://example.invalid/'], { href: 'https://x/' }]) {
      expect(pdfLinkAddress(link(url))).toBeUndefined();
    }
    expect(
      pdfLinkAddress({ type: 'efs-pdf-pages', url: 'https://example.invalid/' }),
    ).toBeUndefined();
    expect(pdfLinkAddress('https://example.invalid/')).toBeUndefined();
    expect(pdfLinkAddress(null)).toBeUndefined();
    expect(pdfLinkAddress(undefined)).toBeUndefined();
  });
});

describe("a page's name, for the frame", () => {
  it("is the app's words around the number, split where the number goes", () => {
    expect(pdfPageLabel((page) => `Page ${page}`)).toEqual(['Page ', '']);
    expect(pdfPageLabel((page) => `${page}. oldal`)).toEqual(['', '. oldal']);
    // A message that leaves the number out still names every page by its number, after it.
    expect(pdfPageLabel(() => 'Page')).toEqual(['Page ', '']);
  });
  it("from the catalog: the number sits in the message's isolate, so it stays balanced", async () => {
    const { t } = await loadTranslator('en');
    const [before, after] = pdfPageLabel((page) => t('files.preview.pdfPageName', { page }));
    expect(`${before}3${after}`).toBe('Page \u20683\u2069');
  });
});

describe('a frame whose worker never answers (issue 164): PDF_ANSWER_MS after the hand-off', () => {
  it("counts the worker's first answer, and anything the frame says after, as an answer; not ready", () => {
    for (const type of [
      'efs-pdf-working',
      'efs-pdf-pages',
      'efs-pdf-drawn',
      'efs-pdf-failed',
      'efs-pdf-link',
      'efs-pdf-slow',
    ])
      expect(isPdfAnswer({ type }), type).toBe(true);
    for (const data of [
      { type: 'efs-pdf-ready' },
      { type: 'efs-pdf' },
      'efs-pdf-working',
      null,
      {},
    ])
      expect(isPdfAnswer(data)).toBe(false);
  });

  it('is 10 s: far above the first answer measured on a 4x slowed CPU (under 0.1 s)', () => {
    expect(PDF_ANSWER_MS).toBe(10_000);
  });

  /** A page whose visibility the test sets, with the listeners answerDeadline left on it. */
  const page = () => {
    let hidden = false;
    const listeners = new Set<() => void>();
    const visibility: Visibility = {
      hidden: () => hidden,
      watch(changed) {
        listeners.add(changed);
        return () => listeners.delete(changed);
      },
    };
    return {
      visibility,
      listeners,
      /** Hidden or shown, with the visibilitychange event (`quiet`: without it). */
      set(to: 'hidden' | 'visible', quiet = false) {
        hidden = to === 'hidden';
        if (!quiet) for (const changed of [...listeners]) changed();
      },
    };
  };
  const deadline = (late: () => void, visibility: Visibility) =>
    answerDeadline(late, PDF_ANSWER_MS, globalThis as unknown as Timers, visibility);
  const timed = (run: () => void) => () => {
    vi.useFakeTimers();
    try {
      run();
    } finally {
      vi.useRealTimers();
    }
  };

  it(
    'a worker that never answers: late once, at PDF_ANSWER_MS of a visible page and not before',
    timed(() => {
      const p = page();
      const late = vi.fn();
      deadline(late, p.visibility);
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      expect(late).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(late).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(PDF_ANSWER_MS * 10);
      p.set('hidden');
      p.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS * 10);
      expect(late).toHaveBeenCalledTimes(1);
      expect(p.listeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    }),
  );

  it(
    'a slow worker that answers just inside it, then reads and draws for minutes: never late',
    timed(() => {
      const p = page();
      const late = vi.fn();
      const d = deadline(late, p.visibility);
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      d.answered();
      // A long read and draw after: no deadline left.
      vi.advanceTimersByTime(10 * 60_000);
      d.answered();
      expect(late).not.toHaveBeenCalled();
      expect(p.listeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    }),
  );

  it(
    'cancelled (the frame went away): never late, and nothing left behind, visible or hidden',
    timed(() => {
      for (const at of ['visible', 'hidden'] as const) {
        const p = page();
        p.set(at);
        const late = vi.fn();
        deadline(late, p.visibility).cancel();
        p.set('visible');
        vi.advanceTimersByTime(PDF_ANSWER_MS * 2);
        expect(late, at).not.toHaveBeenCalled();
        expect(p.listeners.size, at).toBe(0);
        expect(vi.getTimerCount(), at).toBe(0);
      }
    }),
  );

  it(
    'the page hidden when it comes due: not late; shown again, late only after another full window with no answer',
    timed(() => {
      const p = page();
      const late = vi.fn();
      deadline(late, p.visibility);
      vi.advanceTimersByTime(3_000);
      // Another app in front; its timers held (no event seen until it comes back).
      p.set('hidden', true);
      vi.advanceTimersByTime(PDF_ANSWER_MS * 5);
      expect(late).not.toHaveBeenCalled();
      p.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      expect(late).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(late).toHaveBeenCalledTimes(1);
      expect(p.listeners.size).toBe(0);
    }),
  );

  it(
    'the page hidden while it runs: the window starts again, full, when it is shown, even if its timers were held',
    timed(() => {
      const p = page();
      const late = vi.fn();
      deadline(late, p.visibility);
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1_000);
      p.set('hidden');
      vi.advanceTimersByTime(PDF_ANSWER_MS * 3);
      expect(late).not.toHaveBeenCalled();
      p.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      expect(late).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(late).toHaveBeenCalledTimes(1);

      // A browser that held the hidden page's timers: no time passes while it is hidden, and the
      // old timer would come due 1 s after it is shown. It must not: the window starts again.
      const q = page();
      const later = vi.fn();
      deadline(later, q.visibility);
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1_000);
      q.set('hidden');
      q.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      expect(later).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(later).toHaveBeenCalledTimes(1);
    }),
  );

  it(
    'an answer while the page is hidden: never late, and nothing left behind',
    timed(() => {
      const p = page();
      const late = vi.fn();
      const d = deadline(late, p.visibility);
      vi.advanceTimersByTime(2_000);
      p.set('hidden');
      vi.advanceTimersByTime(PDF_ANSWER_MS * 2);
      d.answered();
      expect(p.listeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      p.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS * 3);
      expect(late).not.toHaveBeenCalled();
    }),
  );

  it(
    'made while the page is hidden: no window until it is shown, then a full one',
    timed(() => {
      const p = page();
      p.set('hidden');
      const late = vi.fn();
      deadline(late, p.visibility);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(PDF_ANSWER_MS * 4);
      expect(late).not.toHaveBeenCalled();
      // Still hidden: another change that leaves it hidden starts nothing.
      p.set('hidden');
      expect(vi.getTimerCount()).toBe(0);
      p.set('visible');
      vi.advanceTimersByTime(PDF_ANSWER_MS - 1);
      expect(late).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(late).toHaveBeenCalledTimes(1);
      expect(p.listeners.size).toBe(0);
    }),
  );
});
