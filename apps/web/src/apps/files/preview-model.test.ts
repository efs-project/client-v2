import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Efs, fromJson } from '@efs/sdk';
import type { ByteRangeResult, OpenResult } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { TILE_DEFAULT_MAX_BYTES } from './gallery-model.ts';
import { gameOf } from './game-model.ts';
import { MEDIA_MAX_BYTES, SVG_MAX_BYTES } from './media.ts';
import {
  autoReadLimit,
  classifyContent,
  focusDropped,
  gateKey,
  isMarkdown,
  PDF_MIME,
  PREVIEW_IMAGE_MAX_BYTES,
  PREVIEW_MAX_BYTES,
  PREVIEW_MAX_CHARS,
  type PreviewOptions,
  type PreviewReads,
  type PreviewState,
  pdfSource,
  READER_DEFAULT_MAX_BYTES,
  readCapacity,
  runPreview,
  SAVE_DATA_MAX_BYTES,
  SELECTED_MAX_BYTES,
  savesData,
  selectedLine,
  textViewOf,
  truncatedNote,
} from './preview-model.ts';

// The SDK's recorded results: exactly what it returned against a live fixture chain.
const FIXTURES = `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/`;
function fixture<T>(name: string): T {
  const { result } = JSON.parse(readFileSync(`${FIXTURES}${name}.json`, 'utf8')) as {
    result: unknown;
  };
  return fromJson<T>(JSON.stringify(result));
}

const efs = {} as Efs;
const target = { kind: 'file', subject: `0x${'11'.repeat(32)}` } as const;

function reads(open: OpenResult, bytes?: ByteRangeResult) {
  return {
    openFile: vi.fn(async () => open),
    readBytes: vi.fn(async () => {
      if (!bytes) throw new Error('readBytes must not be called');
      return bytes;
    }),
  } satisfies PreviewReads;
}

async function run(r: PreviewReads, force = false, signal = new AbortController().signal) {
  const states: PreviewState[] = [];
  await runPreview(r, efs, target, signal, (s) => states.push(s), { force });
  return states;
}

describe('runPreview against the SDK fixtures', () => {
  it('shows verified inline bytes as text', async () => {
    const states = await run(reads(fixture('open-inline'), fixture('bytes-inline-verified')));
    expect(states.map((s) => s.phase)).toEqual(['opening', 'reading', 'read']);
    const last = states.at(-1);
    expect(last).toMatchObject({ phase: 'read', bytes: { grade: 'VERIFIED' } });
    expect(last?.phase === 'read' && last.content).toEqual({
      kind: 'text',
      text: 'Meeting at 10:00.\n',
      truncated: false,
    });
  });

  it('keeps "proven absent" and "couldn\'t tell" apart, and shows neither as empty', async () => {
    const absent = await run(reads(fixture('open-absent')));
    const unknown = await run(reads(fixture('open-unknown')));
    expect(absent.at(-1)).toMatchObject({
      phase: 'not-present',
      open: { status: 'ABSENT_PROVEN' },
    });
    expect(unknown.at(-1)).toMatchObject({
      phase: 'not-present',
      open: { status: 'UNKNOWN', reason: { retry: 'transient' } },
    });
  });

  it("openObject's FILE with open UNKNOWN shows as couldn't-tell in the file's pane, read again next time", async () => {
    // A file link whose kind was read but whose HEAD failed on every endpoint (sdk-v2 fd3db9b):
    // the resolver's open is used as given, once; Try again reads the file afresh.
    const r = reads(fixture('open-inline'), fixture('bytes-inline-verified'));
    const states: PreviewState[] = [];
    const signal = new AbortController().signal;
    await runPreview(r, efs, target, signal, (s) => states.push(s), {
      opened: fixture('open-unknown'),
    });
    expect(r.openFile).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({
      phase: 'not-present',
      open: { status: 'UNKNOWN', reason: { retry: 'transient' } },
    });
    await runPreview(r, efs, target, signal, (s) => states.push(s));
    expect(r.openFile).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toMatchObject({ phase: 'read', bytes: { grade: 'VERIFIED' } });
  });

  it('shows web3:// contents verified through the RPC endpoints', async () => {
    const states = await run(reads(fixture('open-external'), fixture('bytes-web3-verified')));
    const last = states.at(-1);
    expect(last).toMatchObject({ phase: 'read', bytes: { grade: 'VERIFIED' } });
    expect(last?.phase === 'read' && last.content?.kind).toBeDefined();
  });

  for (const [name, grade] of [
    ['bytes-external-mismatch', 'MISMATCH'],
    ['bytes-external-unavailable', 'UNAVAILABLE'],
    ['bytes-web3-no-contract', 'UNAVAILABLE'],
    ['bytes-external-unsupported', 'UNSUPPORTED_LOCATOR'],
    ['bytes-policy-blocked', 'POLICY_BLOCKED'],
  ] as const) {
    it(`never shows contents for ${grade} bytes`, async () => {
      const states = await run(reads(fixture('open-external'), fixture(name)));
      const last = states.at(-1);
      expect(last).toMatchObject({ phase: 'read', bytes: { grade } });
      expect(last?.phase === 'read' && last.content).toBeUndefined();
    });
  }

  it('waits for an explicit load above the preview limit', async () => {
    const open = fixture<Extract<OpenResult, { status: 'PRESENT' }>>('open-span');
    const big = { ...open, file: { ...open.file, size: PREVIEW_MAX_BYTES + 1n } };
    const r = reads(big, fixture('bytes-inline-verified'));
    expect((await run(r)).at(-1)).toMatchObject({ phase: 'too-large' });
    expect(r.readBytes).not.toHaveBeenCalled();
    expect((await run(r, true)).at(-1)).toMatchObject({ phase: 'read' });
    expect(r.readBytes).toHaveBeenCalledTimes(1);
  });

  it('a 1.4 MB picture opens with no click (the tile ceiling); a 1.4 MB non-image still asks', async () => {
    const open = fixture<Extract<OpenResult, { status: 'PRESENT' }>>('open-span');
    const size = 1_400_000n;
    const image = { ...open, file: { ...open.file, size, mediaType: 'image/jpeg' } };
    const r = reads(image, fixture('bytes-inline-verified'));
    expect((await run(r)).at(-1)).toMatchObject({ phase: 'read' });
    // No maxBytes (the reader's own capacity bounds it), and within the picture's own limit the
    // read is as before the 200 MB line: no otherLocations option at all.
    const opts = (r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2];
    expect(opts).not.toHaveProperty('maxBytes');
    expect(opts).not.toHaveProperty('otherLocations');
    // Over the picture ceiling, the step names the ceiling that applied.
    const huge = { ...open, file: { ...open.file, size: 11n * 2n ** 20n, mediaType: 'image/png' } };
    expect((await run(reads(huge, fixture('bytes-inline-verified')))).at(-1)).toMatchObject({
      phase: 'too-large',
      limit: BigInt(PREVIEW_IMAGE_MAX_BYTES),
    });
    for (const mediaType of ['text/plain', 'application/zip', undefined]) {
      const other = {
        ...open,
        file: { ...open.file, size, ...(mediaType ? { mediaType } : {}) },
      } as OpenResult;
      const o = reads(other, fixture('bytes-inline-verified'));
      expect((await run(o)).at(-1)).toMatchObject({ phase: 'too-large', limit: PREVIEW_MAX_BYTES });
      expect(o.readBytes).not.toHaveBeenCalled();
    }
  });

  it("the picture ceiling: the reader's setting, within the type's cap, never under 1 MiB", () => {
    expect(PREVIEW_IMAGE_MAX_BYTES).toBe(TILE_DEFAULT_MAX_BYTES);
    expect(autoReadLimit('image/png')).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    expect(autoReadLimit('image/png', 50 * 2 ** 20)).toBe(BigInt(MEDIA_MAX_BYTES.image));
    expect(autoReadLimit('image/svg+xml', 50 * 2 ** 20)).toBe(BigInt(SVG_MAX_BYTES));
    expect(autoReadLimit('image/png', 1000)).toBe(PREVIEW_MAX_BYTES);
    expect(autoReadLimit('IMAGE/PNG; q=1')).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    expect(autoReadLimit('video/mp4')).toBe(PREVIEW_MAX_BYTES);
    expect(autoReadLimit(undefined)).toBe(PREVIEW_MAX_BYTES);
  });

  it('a PDF that declares application/pdf reads by the picture default and setting, no cap of its own', async () => {
    expect(autoReadLimit('application/pdf')).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    expect(autoReadLimit('Application/PDF; x=1')).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    // The setting, past the picture cap too (a PDF has no type cap: PDF_MIME's note).
    expect(autoReadLimit('application/pdf', 50 * 2 ** 20)).toBe(BigInt(50 * 2 ** 20));
    expect(autoReadLimit('application/pdf', 1000)).toBe(PREVIEW_MAX_BYTES);
    // Only a declared type can raise the step: an undeclared PDF is known only once read.
    expect(autoReadLimit('')).toBe(PREVIEW_MAX_BYTES);
    expect(autoReadLimit('application/octet-stream')).toBe(PREVIEW_MAX_BYTES);

    // The catalog's largest PDF (21-lessons.pdf, 19,286,327 bytes): "Load it" at the default,
    // then a read with no maxBytes (the SDK's own 50 MiB applies), shown as a PDF.
    const open = fixture<Extract<OpenResult, { status: 'PRESENT' }>>('open-span');
    const pdf = new TextEncoder().encode('%PDF-1.7\n%\u00e2\u00e3\n1 0 obj\n');
    const verified = { ...fixture<ByteRangeResult>('bytes-inline-verified'), bytes: pdf };
    const big = {
      ...open,
      file: { ...open.file, size: 19_286_327n, mediaType: 'application/pdf' },
    } as OpenResult;
    const r = reads(big, verified);
    expect((await run(r)).at(-1)).toMatchObject({
      phase: 'too-large',
      limit: BigInt(PREVIEW_IMAGE_MAX_BYTES),
    });
    expect(r.readBytes).not.toHaveBeenCalled();
    const loaded = (await run(r, true)).at(-1) as PreviewState;
    expect(loaded).toMatchObject({ phase: 'read', content: { kind: 'pdf' } });
    expect((r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2]).not.toHaveProperty(
      'maxBytes',
    );
    expect(pdfSource(loaded)).toBe(pdf);
    // With the setting at 20 MB it opens with no click.
    const states: PreviewState[] = [];
    await runPreview(
      reads(big, verified),
      efs,
      target,
      new AbortController().signal,
      (x) => states.push(x),
      { imageMaxBytes: 20 * 2 ** 20 },
    );
    expect(states.at(-1)).toMatchObject({ phase: 'read', content: { kind: 'pdf' } });
  });

  it('pdfSource: only VERIFIED bytes classified as a PDF that start with %PDF-', () => {
    const open = fixture<Extract<OpenResult, { status: 'PRESENT' }>>('open-span');
    const bytes = fixture<ByteRangeResult>('bytes-inline-verified');
    const pdf = new TextEncoder().encode('%PDF-1.4\n');
    const read = (b: Uint8Array, grade: string, content?: PreviewState & object) =>
      ({
        phase: 'read',
        open,
        bytes: { ...bytes, bytes: b, grade },
        ...(content ?? { content: classifyContent(b) }),
      }) as PreviewState;
    expect(pdfSource(read(pdf, 'VERIFIED'))).toBe(pdf);
    for (const grade of ['UNVERIFIED', 'MISMATCH', 'UNAVAILABLE']) {
      expect(pdfSource(read(pdf, grade))).toBeUndefined();
    }
    // A state that claims a PDF over bytes that aren't one: still nothing.
    const html = new TextEncoder().encode('<!doctype html><script>1</script>');
    expect(
      pdfSource(read(html, 'VERIFIED', { content: { kind: 'pdf' } } as never)),
    ).toBeUndefined();
    expect(
      pdfSource(
        read(new TextEncoder().encode('%PDF-1.4'), 'VERIFIED', {
          content: { kind: 'text', text: '%PDF-1.4', truncated: false },
        } as never),
      ),
    ).toBeUndefined();
    expect(pdfSource({ phase: 'opening' })).toBeUndefined();
    expect(PDF_MIME).toBe('application/pdf');
  });

  it('stops quietly when the target or session changes mid-read', async () => {
    const controller = new AbortController();
    const r = reads(fixture('open-inline'), fixture('bytes-inline-verified'));
    r.openFile.mockImplementation(async () => {
      controller.abort();
      return fixture('open-inline');
    });
    const states = await run(r, false, controller.signal);
    expect(states.map((s) => s.phase)).toEqual(['opening']);
    expect(r.readBytes).not.toHaveBeenCalled();
  });
});

describe('the Selected item line, the reader capacity and other locations', () => {
  const present = fixture<Extract<OpenResult, { status: 'PRESENT' }>>('open-span');
  const sized = (size: bigint, mediaType?: string) =>
    ({
      ...present,
      file: { ...present.file, size, ...(mediaType ? { mediaType } : {}) },
    }) as OpenResult;
  const verified = fixture<ByteRangeResult>('bytes-inline-verified');
  /** A reader whose capacity is `maxBytes` (GatewayConfig.maxBytes); unset, the SDK default. */
  const readerOf = (maxBytes?: bigint) =>
    ({ gateways: maxBytes === undefined ? {} : { maxBytes } }) as unknown as Efs;
  async function runWith(r: PreviewReads, reader: Efs, o: PreviewOptions) {
    const states: PreviewState[] = [];
    await runPreview(r, reader, target, new AbortController().signal, (x) => states.push(x), o);
    return states;
  }
  const optsOf = (r: ReturnType<typeof reads>) =>
    (r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2] as Record<string, unknown>;

  it('Save-Data: only navigator.connection.saveData === true; no connection is the one 200 MB line', () => {
    expect(savesData({ connection: { saveData: true } })).toBe(true);
    for (const nav of [
      undefined,
      {},
      { connection: undefined },
      { connection: {} },
      { connection: { saveData: false } },
      { connection: { saveData: 'true' } },
      // Nothing else about the connection is read: a slow cellular link is still the one line.
      { connection: { type: 'cellular', effectiveType: 'slow-2g', downlink: 0.05 } },
    ]) {
      expect(savesData(nav)).toBe(false);
      expect(selectedLine(nav)).toBe(SELECTED_MAX_BYTES);
    }
    expect(selectedLine({ connection: { saveData: true } })).toBe(SAVE_DATA_MAX_BYTES);
    expect(SAVE_DATA_MAX_BYTES).toBe(1_048_576n);
    expect(SELECTED_MAX_BYTES).toBe(200_000_000n);
  });

  it('the line is a prompt policy, never the read limit: 200,000,000 − 1 and exactly 200,000,000 read by themselves, + 1 asks (a reader whose capacity is above it)', async () => {
    const reader = readerOf(300_000_000n);
    for (const size of [SELECTED_MAX_BYTES - 1n, SELECTED_MAX_BYTES]) {
      const r = reads(sized(size, 'text/html'), verified);
      expect((await runWith(r, reader, { autoMaxBytes: SELECTED_MAX_BYTES })).at(-1)).toMatchObject(
        { phase: 'read' },
      );
      expect(optsOf(r)).not.toHaveProperty('maxBytes');
    }
    const over = reads(sized(SELECTED_MAX_BYTES + 1n, 'text/html'), verified);
    const asks = (await runWith(over, reader, { autoMaxBytes: SELECTED_MAX_BYTES })).at(-1);
    expect(asks).toMatchObject({ phase: 'too-large', limit: SELECTED_MAX_BYTES });
    expect(asks).not.toHaveProperty('beyondReader');
    expect(over.readBytes).not.toHaveBeenCalled();
    // "Load it" reads it, with no maxBytes: the reader's capacity (300 MB here) is the bound.
    expect(
      (await runWith(over, reader, { autoMaxBytes: SELECTED_MAX_BYTES, force: true })).at(-1),
    ).toMatchObject({ phase: 'read' });
    expect(optsOf(over)).not.toHaveProperty('maxBytes');
  });

  it('past the reader capacity (50 MiB + 1): too large to open on both paths, no "Load it", nothing read', async () => {
    expect(readCapacity(readerOf())).toBe(50n * 1024n * 1024n);
    expect(READER_DEFAULT_MAX_BYTES).toBe(52_428_800n);
    const reader = readerOf();
    for (const force of [false, true]) {
      const r = reads(sized(READER_DEFAULT_MAX_BYTES + 1n, 'text/html'), verified);
      const last = (await runWith(r, reader, { autoMaxBytes: SELECTED_MAX_BYTES, force })).at(-1);
      expect(last).toMatchObject({
        phase: 'too-large',
        limit: READER_DEFAULT_MAX_BYTES,
        beyondReader: true,
      });
      expect(r.readBytes).not.toHaveBeenCalled();
    }
    // At exactly the capacity it reads by itself under the Selected item's line.
    const at = reads(sized(READER_DEFAULT_MAX_BYTES, 'text/html'), verified);
    expect((await runWith(at, reader, { autoMaxBytes: SELECTED_MAX_BYTES })).at(-1)).toMatchObject({
      phase: 'read',
    });
    // A picture past the capacity too, whatever its own rule.
    const pic = reads(sized(READER_DEFAULT_MAX_BYTES + 1n, 'image/png'), verified);
    expect((await runWith(pic, reader, { imageMaxBytes: 100 * 2 ** 20 })).at(-1)).toMatchObject({
      beyondReader: true,
    });
  });

  it('the Wiki keeps 1 MiB: with no line named, 1 MiB + 1 asks; wiki.ts names none', async () => {
    const r = reads(sized(PREVIEW_MAX_BYTES + 1n, 'text/markdown'), verified);
    expect((await runWith(r, readerOf(), {})).at(-1)).toMatchObject({
      phase: 'too-large',
      limit: PREVIEW_MAX_BYTES,
    });
    expect(r.readBytes).not.toHaveBeenCalled();
    const wiki = readFileSync(fileURLToPath(new URL('./wiki.ts', import.meta.url)), 'utf8');
    expect(wiki.match(/runPreview\(/g)?.length).toBe(2);
    expect(wiki).not.toMatch(/autoMaxBytes|selectedLine|SELECTED_MAX_BYTES/);
  });

  it("pictures and PDFs keep their own rule under the Selected item's line; every other kind takes the line", () => {
    const line = SELECTED_MAX_BYTES;
    expect(autoReadLimit('image/png', undefined, line)).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    expect(autoReadLimit('image/png', 50 * 2 ** 20, line)).toBe(BigInt(MEDIA_MAX_BYTES.image));
    expect(autoReadLimit('image/svg+xml', 50 * 2 ** 20, line)).toBe(BigInt(SVG_MAX_BYTES));
    expect(autoReadLimit('image/png', 1000, line)).toBe(PREVIEW_MAX_BYTES);
    expect(autoReadLimit('application/pdf', undefined, line)).toBe(BigInt(PREVIEW_IMAGE_MAX_BYTES));
    for (const type of ['text/html', 'video/mp4', 'application/octet-stream', undefined]) {
      expect(autoReadLimit(type, undefined, line)).toBe(line);
    }
    expect(autoReadLimit('text/html', undefined, SAVE_DATA_MAX_BYTES)).toBe(PREVIEW_MAX_BYTES);
  });

  it('other locations: an unasked read of HTML over 1 MiB turns them off; at 1 MiB and under it passes nothing (unchanged); Try again and "Load it" turn them on', async () => {
    const reader = readerOf();
    const line = { autoMaxBytes: SELECTED_MAX_BYTES };
    const big = reads(sized(PREVIEW_MAX_BYTES + 1n, 'text/html'), verified);
    // The read says so (`ownOnly`), so a failure can offer the other locations as one press.
    expect((await runWith(big, reader, line)).at(-1)).toMatchObject({ ownOnly: true });
    expect(optsOf(big)).toMatchObject({ otherLocations: false });
    const small = reads(sized(PREVIEW_MAX_BYTES, 'text/html'), verified);
    expect((await runWith(small, reader, line)).at(-1)).not.toHaveProperty('ownOnly');
    expect(optsOf(small)).not.toHaveProperty('otherLocations');
    for (const pressed of [{ asked: true }, { force: true }]) {
      const r = reads(sized(PREVIEW_MAX_BYTES + 1n, 'text/html'), verified);
      expect((await runWith(r, reader, { ...line, ...pressed })).at(-1)).not.toHaveProperty(
        'ownOnly',
      );
      expect(optsOf(r)).toMatchObject({ otherLocations: true });
    }
    // Try again stays within the line: asked is not "Load it".
    const saving = reads(sized(PREVIEW_MAX_BYTES + 1n, 'text/html'), verified);
    expect(
      (await runWith(saving, reader, { autoMaxBytes: SAVE_DATA_MAX_BYTES, asked: true })).at(-1),
    ).toMatchObject({ phase: 'too-large' });
    expect(saving.readBytes).not.toHaveBeenCalled();
  });

  it("other locations follow the type's own limit: a picture or a PDF within it passes nothing, in the Selected item and the Wiki; a picture past it, forced, turns them on; text over 1 MiB turns them off", async () => {
    const reader = readerOf();
    for (const pane of [{ autoMaxBytes: SELECTED_MAX_BYTES }, {}]) {
      for (const [size, type] of [
        [1_400_000n, 'image/jpeg'],
        [5n * 2n ** 20n, 'image/png'],
        [9n * 2n ** 20n, 'application/pdf'],
      ] as const) {
        const r = reads(sized(size, type), verified);
        expect((await runWith(r, reader, pane)).at(-1)).not.toHaveProperty('ownOnly');
        expect(optsOf(r)).not.toHaveProperty('otherLocations');
      }
      // The reader's picture setting moves the limit (within the type cap): 5 MiB is past a 2 MiB
      // setting, so it asks; a 1.5 MiB picture within it passes nothing.
      const set = { ...pane, imageMaxBytes: 2 * 2 ** 20 };
      const within = reads(sized(1_500_000n, 'image/png'), verified);
      await runWith(within, reader, set);
      expect(optsOf(within)).not.toHaveProperty('otherLocations');
      const past = reads(sized(5n * 2n ** 20n, 'image/png'), verified);
      expect((await runWith(past, reader, set)).at(-1)).toMatchObject({ phase: 'too-large' });
      expect(past.readBytes).not.toHaveBeenCalled();
    }
    // Past the picture's limit, "Load it" (forced): other locations on.
    const forced = reads(sized(11n * 2n ** 20n, 'image/png'), verified);
    expect((await runWith(forced, reader, { force: true })).at(-1)).toMatchObject({
      phase: 'read',
    });
    expect(optsOf(forced)).toMatchObject({ otherLocations: true });
    // Text of 1 MiB + 1, read by itself under the Selected item's line: own locations only.
    const text = reads(sized(PREVIEW_MAX_BYTES + 1n, 'text/plain'), verified);
    expect(
      (await runWith(text, reader, { autoMaxBytes: SELECTED_MAX_BYTES })).at(-1),
    ).toMatchObject({ phase: 'read', ownOnly: true });
    expect(optsOf(text)).toMatchObject({ otherLocations: false });
  });

  it("a superseded selection's read is aborted: the signal readBytes holds fires, and nothing more is shown", async () => {
    let held: AbortSignal | undefined;
    const r = {
      openFile: vi.fn(async () => sized(PREVIEW_MAX_BYTES + 1n, 'text/html')),
      readBytes: vi.fn(
        (_efs: Efs, _file: unknown, o?: { signal?: AbortSignal }) =>
          new Promise<ByteRangeResult>((resolve) => {
            held = o?.signal;
            // The reader answers late, after the selection moved on.
            o?.signal?.addEventListener('abort', () => setTimeout(() => resolve(verified), 0));
          }),
      ),
    } satisfies PreviewReads;
    const selection = new AbortController();
    const states: PreviewState[] = [];
    const done = runPreview(r, readerOf(), target, selection.signal, (x) => states.push(x), {
      autoMaxBytes: SELECTED_MAX_BYTES,
    });
    await vi.waitFor(() => expect(held).toBeDefined());
    expect(held?.aborted).toBe(false);
    selection.abort(); // the pane's next selection disposes this run's scope
    await done;
    expect(held?.aborted).toBe(true);
    expect(states.map((x) => x.phase)).toEqual(['opening', 'reading']);
  });
});

describe('runPreview publisher origins', () => {
  it('a blocked publisher location names the origin that one click could allow', async () => {
    const states = await run(reads(fixture('open-external'), fixture('bytes-external-blocked')));
    const last = states.at(-1);
    expect(last).toMatchObject({
      phase: 'read',
      bytes: { grade: 'POLICY_BLOCKED', blockedOrigins: ['https://files.example'] },
    });
    expect(last?.phase === 'read' && last.content).toBeUndefined();
  });

  it('a one-time load passes exactly that origin to that read, and shows verified bytes', async () => {
    const r = reads(fixture('open-external'), fixture('bytes-external-allowed-once'));
    const states: PreviewState[] = [];
    await runPreview(r, efs, target, new AbortController().signal, (s) => states.push(s), {
      allowOrigins: ['https://files.example'],
    });
    expect((r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2]).toMatchObject({
      allowOrigins: ['https://files.example'],
    });
    const last = states.at(-1);
    expect(last?.phase === 'read' && last.content).toEqual({
      kind: 'text',
      text: 'hello from a gateway\n',
      truncated: false,
    });
  });

  it('never sends allowOrigins unless asked', async () => {
    const r = reads(fixture('open-inline'), fixture('bytes-inline-verified'));
    await run(r);
    expect((r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2]).not.toHaveProperty(
      'allowOrigins',
    );
  });
});

describe('runPreview Lens', () => {
  it("resolves the head under a shared link's Lens when one is given", async () => {
    const r = reads(fixture('open-absent'));
    const lens = { principals: [`0x${'00'.repeat(12)}${'12'.repeat(20)}`] } as never;
    await runPreview(r, efs, target, new AbortController().signal, () => {}, { lens });
    expect((r.openFile.mock.calls[0] as unknown[] | undefined)?.[2]).toMatchObject({ lens });
  });
});

describe('classifyContent', () => {
  it('media comes first: images by signature, and SVG (text) only as an image', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(classifyContent(png)).toEqual({
      kind: 'media',
      media: { kind: 'image', mime: 'image/png' },
    });
    expect(classifyContent(utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toEqual({
      kind: 'media',
      media: { kind: 'image', mime: 'image/svg+xml' },
    });
  });

  const utf8 = (s: string) => new TextEncoder().encode(s);
  it('decodes UTF-8 text, including non-ASCII', () => {
    expect(classifyContent(utf8('héllo ✓'))).toEqual({
      kind: 'text',
      text: 'héllo ✓',
      truncated: false,
    });
  });
  it('treats NUL bytes and invalid UTF-8 as binary rather than guessing', () => {
    expect(classifyContent(new Uint8Array([0x68, 0x00, 0x69]))).toEqual({ kind: 'binary' });
    expect(classifyContent(new Uint8Array([0xff, 0xfe, 0x41]))).toEqual({ kind: 'binary' });
  });
  it('uses the declared media type only as a hint the bytes must agree with', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const image = { kind: 'image', mime: 'image/png' };
    // Agreeing (any image subtype), absent, or cleared: shown by the bytes' own signature.
    expect(classifyContent(png, 'image/jpeg')).toEqual({ kind: 'media', media: image });
    expect(classifyContent(png, undefined)).toEqual({ kind: 'media', media: image });
    expect(classifyContent(png, '')).toEqual({ kind: 'media', media: image });
    // Disagreeing: neither is trusted, so nothing is shown.
    expect(classifyContent(png, 'video/mp4')).toEqual({
      kind: 'mismatch',
      declared: 'video/mp4',
      media: image,
    });
    expect(classifyContent(png, 'text/plain')).toMatchObject({ kind: 'mismatch' });
    // A declared type never makes bytes count as media: text stays text.
    expect(classifyContent(utf8('hello'), 'image/png')).toEqual({
      kind: 'text',
      text: 'hello',
      truncated: false,
    });
  });
  it('a PDF by its own signature; a declared type other than application/pdf stops it', () => {
    const pdf = utf8('%PDF-1.4\n%\u00e2\u00e3\n1 0 obj');
    const binaryPdf = new Uint8Array([...utf8('%PDF-1.7\n'), 0x00, 0xff, 0xfe]);
    expect(classifyContent(pdf)).toEqual({ kind: 'pdf' });
    expect(classifyContent(binaryPdf)).toEqual({ kind: 'pdf' });
    expect(classifyContent(pdf, '')).toEqual({ kind: 'pdf' });
    expect(classifyContent(pdf, 'application/pdf')).toEqual({ kind: 'pdf' });
    expect(classifyContent(pdf, 'Application/PDF; x=1')).toEqual({ kind: 'pdf' });
    for (const declared of ['text/html', 'application/octet-stream', 'image/png', 'text/plain']) {
      expect(classifyContent(pdf, declared)).toEqual({
        kind: 'mismatch',
        declared,
        media: { kind: 'pdf', mime: 'application/pdf' },
      });
    }
    // A PDF that goes on as an HTML page is still only ever a PDF (never text/html).
    expect(classifyContent(utf8('%PDF-1.4\n<!doctype html><script>alert(1)</script>'))).toEqual({
      kind: 'pdf',
    });
    // Not at the very start, or cut short: not a PDF.
    expect(classifyContent(utf8(' %PDF-1.4'))).toMatchObject({ kind: 'text' });
    expect(classifyContent(utf8('\uFEFF%PDF-1.4'))).toMatchObject({ kind: 'text' });
    expect(classifyContent(utf8('%PDF'))).toMatchObject({ kind: 'text' });
    expect(classifyContent(utf8('%pdf-1.4'))).toMatchObject({ kind: 'text' });
  });
  it('cuts very long text for display and says so', () => {
    const content = classifyContent(utf8('a'.repeat(PREVIEW_MAX_CHARS + 5)));
    expect(content).toMatchObject({ kind: 'text', truncated: true });
    expect(content.kind === 'text' && content.text.length).toBe(PREVIEW_MAX_CHARS);
  });
});

describe('textViewOf and truncatedNote: "Only the beginning is shown" only under the text itself', () => {
  const cut = { kind: 'text', text: 'a', truncated: true } as const;
  const whole = { kind: 'text', text: 'a', truncated: false } as const;
  const view = (o: Partial<Parameters<typeof textViewOf>[0]>) =>
    textViewOf({ video: false, game: false, markdown: false, source: false, ...o });

  it('settles the view in the order the Preview shows it: card, player, formatted, as written', () => {
    expect(view({ video: true, game: true, markdown: true })).toEqual({
      kind: 'video',
      source: false,
    });
    expect(view({ game: true, markdown: true, source: true })).toEqual({
      kind: 'game',
      source: true,
    });
    expect(view({ markdown: true })).toEqual({ kind: 'markdown', source: false });
    expect(view({ source: true })).toEqual({ kind: 'plain' });
  });

  it('the text as written, or a markdown file formatted or as its source: the beginning, said', () => {
    for (const v of [view({}), view({ markdown: true }), view({ markdown: true, source: true })]) {
      expect(truncatedNote(cut, v)).toBe(true);
      expect(truncatedNote(whole, v)).toBe(false);
    }
  });

  it('a game or a watch link alone is made from the whole file: never the note', () => {
    for (const v of [view({ game: true }), view({ video: true })]) {
      expect(truncatedNote(cut, v)).toBe(false);
      expect(truncatedNote(whole, v)).toBe(false);
    }
  });

  it('a game or a watch link with its source shown: the source is the beginning, said', () => {
    for (const v of [view({ game: true, source: true }), view({ video: true, source: true })]) {
      expect(truncatedNote(cut, v)).toBe(true);
      expect(truncatedNote(whole, v)).toBe(false);
    }
  });

  it('a game past PREVIEW_MAX_CHARS runs from all of its bytes, not the cut text', () => {
    const page = `<!doctype html><title>Big</title><p>${'x'.repeat(PREVIEW_MAX_CHARS)}</p><p>end</p>`;
    const bytes = new TextEncoder().encode(page);
    const content = classifyContent(bytes, 'text/html');
    expect(content).toMatchObject({ kind: 'text', truncated: true });
    expect(gameOf(bytes, 'text/html')).toEqual({ status: 'game', html: page });
  });
});

describe('isMarkdown', () => {
  it('by its declared type, parameters and case aside', () => {
    expect(isMarkdown('text/markdown', undefined)).toBe(true);
    expect(isMarkdown('Text/Markdown; charset=utf-8', undefined)).toBe(true);
    expect(isMarkdown('text/x-markdown', 'notes')).toBe(true);
  });

  it('by the name it was listed under', () => {
    expect(isMarkdown(undefined, 'README.md')).toBe(true);
    expect(isMarkdown('text/plain', 'guide.MARKDOWN')).toBe(true);
  });

  it('otherwise plain text: a name that only contains .md, or no name and no type', () => {
    expect(isMarkdown(undefined, undefined)).toBe(false);
    expect(isMarkdown('text/plain', 'notes.md.txt')).toBe(false);
    expect(isMarkdown(undefined, 'md')).toBe(false);
  });
});

describe('gateKey: the media gate by what a link opens', () => {
  it('a file by its subject and a version by its record id, lowercase', () => {
    const id = `0x${'AB'.repeat(32)}`;
    expect(gateKey({ kind: 'file', subject: id as never })).toBe(id.toLowerCase());
    // A public-tier version row opens by its revision link: gated by the same id its row named.
    expect(gateKey({ kind: 'revision', recordId: id as never })).toBe(id.toLowerCase());
  });
});

describe('focusDropped (issue 177)', () => {
  const body = { isConnected: true };
  const gone = { isConnected: false };
  const here = { isConnected: true };

  it('is true when what had focus in the pane left with the render and focus fell to the page', () => {
    expect(focusDropped(gone, body, body)).toBe(true);
    expect(focusDropped(gone, null, body)).toBe(true);
    // A browser that still names the removed element (or another one gone with it).
    expect(focusDropped(gone, gone, body)).toBe(true);
    expect(focusDropped(gone, { isConnected: false }, body)).toBe(true);
  });

  it('is false when nothing in the pane had focus: focus elsewhere is never taken', () => {
    expect(focusDropped(undefined, body, body)).toBe(false);
    expect(focusDropped(undefined, null, body)).toBe(false);
    expect(focusDropped(undefined, here, body)).toBe(false);
  });

  it('is false when what had focus is still there', () => {
    expect(focusDropped(here, here, body)).toBe(false);
    expect(focusDropped(here, body, body)).toBe(false);
  });

  it('is false when focus already went somewhere still on the page', () => {
    expect(focusDropped(gone, here, body)).toBe(false);
  });
});
