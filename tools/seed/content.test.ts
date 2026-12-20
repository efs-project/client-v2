import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERSONAS } from '../dev/personas.ts';
import {
  contentBytes,
  externalProblem,
  externalSizeWarning,
  fileOfStep,
  IPFS_RECIPE,
  ipfsCidOf,
  loadSeed,
  parseSeed,
  READER_DEFAULT_MAX_BYTES,
  rawCidOf,
  svgProblem,
} from './content.ts';
import { encodePicture, PICTURES } from './gallery-png.ts';

const TEXTS: Record<string, string> = {
  'bg.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#g)"/><!-- {{a}} --></svg>',
  'a.md': 'by {{a}}',
  'b.md': 'by {{b}} and {{a}}',
  'bad.md': '{{c}}',
  // Binary files come to parseSeed as base64.
  'p.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2]).toString(
    'base64',
  ),
  'fake.png': Buffer.from('not a png').toString('base64'),
  'p.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString('base64'),
  'big.png': Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(16 * 1024),
  ]).toString('base64'),
};
const read = (f: string) => {
  const t = TEXTS[f];
  if (t === undefined) throw new Error(`${f}: not found`);
  return t;
};
const doc = (steps: unknown[], curators: unknown = { a: { name: 'One' }, b: { name: 'Two' } }) => ({
  schema: 'efs-seed/1',
  curators,
  steps,
});
const folder = { id: 'f', by: 'a', do: 'folder', name: 'Folder' };
const file = { id: 'x', by: 'a', do: 'file', in: 'f', name: 'x.md', text: 'a.md' };

describe('the shared root as a parent (Codex 2026-12-14)', () => {
  const root = { id: 'top', by: 'a', do: 'root' };

  it('is its own step: files, links and polls go in it by its id', () => {
    const s = parseSeed(doc([root, { ...file, in: 'top', name: 'README.md' }]), read);
    expect(s.steps[0]).toEqual({ id: 'top', by: 'a', do: 'root' });
    expect(s.steps[1]).toMatchObject({ do: 'file', in: 'top', name: 'README.md' });
  });

  it('takes no words, name or in: never an empty path, a name or a home', () => {
    for (const extra of [{ words: [] }, { words: ['x'] }, { name: 'x' }, { in: 'f' }])
      expect(
        () => parseSeed(doc([folder, { ...root, ...extra }]), read),
        JSON.stringify(extra),
      ).toThrow(/the root step takes no words, name or in/);
  });

  it('is still not an empty path step', () => {
    expect(() => parseSeed(doc([{ id: 'p', by: 'a', do: 'path', words: [] }]), read)).toThrow(
      /expected a list of folded words/,
    );
  });

  it('is not a folder a folder step goes in', () => {
    expect(() =>
      parseSeed(doc([root, { id: 'g', by: 'a', do: 'folder', name: 'G', in: 'top' }]), read),
    ).toThrow(/is a root step; expected folder/);
  });
});

describe('a seed is checked before any chain is touched', () => {
  it('renders the names into the texts and digests the result', () => {
    const s = parseSeed(
      doc([folder, file, { id: 'y', by: 'b', do: 'file', in: 'f', name: 'y.md', text: 'b.md' }]),
      read,
    );
    expect(s.steps.map((x) => ('text' in x ? x.text : null))).toEqual([
      null,
      'by One',
      'by Two and One',
    ]);
    expect(s.digest).toMatch(/^[0-9a-f]{64}$/);
    const renamed = parseSeed(doc([folder, file]), read, { a: 'Other' });
    expect(renamed.digest).not.toBe(parseSeed(doc([folder, file]), read).digest);
  });

  it('refuses a step that refers to a later or wrong-kind step', () => {
    expect(() => parseSeed(doc([file, folder]), read)).toThrow(
      /step x\.in: "f" is not an earlier step/,
    );
    expect(() =>
      parseSeed(
        doc([folder, file, { id: 'l', by: 'b', do: 'link', in: 'x', name: 'n', target: 'x' }]),
        read,
      ),
    ).toThrow(/"x" is a file step; expected folder/);
  });

  it('puts files and links at a shared path, which nobody owns', () => {
    const path = { id: 'p', by: 'a', do: 'path', words: ['humanode', 'getting-started'] };
    const s = parseSeed(
      doc([
        path,
        { id: 'x', by: 'a', do: 'file', in: 'p', name: 'x.md', text: 'a.md' },
        // B links A's file at the path with no adopt: the path's Lens is the reader's view.
        { id: 'l', by: 'b', do: 'link', in: 'p', name: 'l.md', target: 'x' },
      ]),
      read,
    );
    expect(s.steps[0]).toEqual(path);
    for (const words of [[], ['Humanode'], ['a/b'], 'humanode', [7]])
      expect(() => parseSeed(doc([{ ...path, words }]), read)).toThrow(/folded words/);
  });

  it('folds a non-ASCII path word with the loaded fold (efs/fold/1), and says when it is not loaded', async () => {
    const { loadWordFold } = await import('@efs/sdk');
    const at = (words: string[]) => doc([{ id: 'p', by: 'a', do: 'path', words }]);
    // Before the fold is loaded (this file's own module graph): a word the fold would change is a
    // plain refusal that says what to do; one already folded needs no fold (sdk-v2 24b1c72).
    expect(() => parseSeed(at(['École']), read)).toThrow(/await loadWordFold\(\)/);
    expect(parseSeed(at(['école']), read).steps[0]).toMatchObject({ words: ['école'] });
    await loadWordFold();
    expect(parseSeed(at(['humanode', 'école']), read).steps[0]).toMatchObject({
      words: ['humanode', 'école'],
    });
    // "École" folds to "école", and "straße" to "strasse": a seed holds the folded word only.
    for (const word of ['École', 'straße'])
      expect(() => parseSeed(at([word]), read)).toThrow(/folded words/);
  });

  it("refuses an edit of the other curator's file", () => {
    expect(() =>
      parseSeed(
        doc([folder, file, { id: 'e', by: 'b', do: 'edit', file: 'x', text: 'a.md' }]),
        read,
      ),
    ).toThrow(/another curator's file/);
  });

  it("refuses a link to the other curator's file unless the folder's owner adopts it", () => {
    const bFolder = { id: 'g', by: 'b', do: 'folder', name: 'Mine' };
    const link = { id: 'l', by: 'b', do: 'link', in: 'g', name: 'x.md', target: 'x' };
    // No adopt: the row would be "Other" in B's folder (no HEAD under B's place Lens).
    expect(() => parseSeed(doc([folder, file, bFolder, link]), read)).toThrow(
      /step l\.target: "x" is the other curator's file: add an adopt step by curator b/,
    );
    // B adopts the first version, or an edit of it; before or after the link.
    const adoptFirst = { id: 'ad', by: 'b', do: 'adopt', revision: 'x' };
    expect(() => parseSeed(doc([folder, file, bFolder, link, adoptFirst]), read)).not.toThrow();
    const edit = { id: 'e', by: 'a', do: 'edit', file: 'x', text: 'a.md' };
    const adoptEdit = { id: 'ad', by: 'b', do: 'adopt', revision: 'e' };
    expect(() =>
      parseSeed(doc([folder, file, bFolder, edit, adoptEdit, link]), read),
    ).not.toThrow();
    // An adopt by the wrong curator doesn't count; a link to the owner's own file needs none.
    const adoptByA = { id: 'ad', by: 'a', do: 'adopt', revision: 'x' };
    expect(() => parseSeed(doc([folder, file, bFolder, link, adoptByA]), read)).toThrow(
      /add an adopt step by curator b/,
    );
    const ownLink = { id: 'm', by: 'a', do: 'link', in: 'f', name: 'again.md', target: 'x' };
    expect(() => parseSeed(doc([folder, file, ownLink]), read)).not.toThrow();
  });

  it('refuses duplicate ids, unknown placeholders, unknown curators and bad names', () => {
    expect(() => parseSeed(doc([folder, folder]), read)).toThrow(/used twice/);
    expect(() => parseSeed(doc([folder, { ...file, text: 'bad.md' }]), read)).toThrow(
      /unknown placeholder \{\{c\}\}/,
    );
    expect(() =>
      parseSeed(doc([folder], { a: { name: 'One' }, b: { name: 'Two' }, c: {} }), read),
    ).toThrow(/"a" and "b"/);
    expect(() =>
      parseSeed(doc([folder], { a: { name: 'One' }, b: { name: 'rlo\u202Ehere' } }), read),
    ).toThrow(/1 to 40 characters/);
    expect(() =>
      parseSeed(doc([folder], { a: { name: 'Same' }, b: { name: 'Same' } }), read),
    ).toThrow(/different names/);
    expect(() => parseSeed({ ...doc([folder]), schema: 'other' }, read)).toThrow(/schema/);
  });

  it('names the file a revision step belongs to', () => {
    const s = parseSeed(
      doc([folder, file, { id: 'e', by: 'a', do: 'edit', file: 'x', text: 'a.md' }]),
      read,
    );
    expect(fileOfStep(s.steps, 'e')).toBe('x');
    expect(fileOfStep(s.steps, 'x')).toBe('x');
    expect(() => fileOfStep(s.steps, 'f')).toThrow(/not a file or an edit/);
  });
});

describe('media types', () => {
  it('defaults to Markdown, and publishes any other type byte for byte, with no names put in', () => {
    const s = parseSeed(
      doc([
        folder,
        file,
        {
          id: 'bg',
          by: 'a',
          do: 'file',
          in: 'f',
          name: 'bg.svg',
          text: 'bg.svg',
          mediaType: 'image/svg+xml',
        },
      ]),
      read,
    );
    const [, md, svg] = s.steps as readonly { mediaType?: string; text?: string }[];
    expect(md?.mediaType).toBe('text/markdown');
    expect(svg?.mediaType).toBe('image/svg+xml');
    expect(svg?.text).toContain('{{a}}');
  });

  it('refuses a type it does not publish', () => {
    expect(() => parseSeed(doc([folder, { ...file, mediaType: 'image/gif' }]), read)).toThrow(
      /mediaType: one of text\/markdown/,
    );
  });

  it('publishes a PNG byte for byte (carried as base64), and refuses one without the signature or too large', () => {
    const png = { ...file, id: 'p', name: 'p.png', text: 'p.png', mediaType: 'image/png' };
    const s = parseSeed(doc([folder, png]), read);
    const step = s.steps[1] as { text: string; mediaType: string };
    expect([...contentBytes(step)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2,
    ]);
    expect([...contentBytes({ text: 'é', mediaType: 'text/plain' })]).toEqual([0xc3, 0xa9]);
    expect(() => parseSeed(doc([folder, { ...png, text: 'fake.png' }]), read)).toThrow(/not a PNG/);
    expect(() => parseSeed(doc([folder, { ...png, text: 'big.png' }]), read)).toThrow(/over 16384/);
  });

  it('publishes a JPEG byte for byte, and refuses one without the JPEG signature (a PNG included)', () => {
    const jpg = { ...file, id: 'j', name: 'j.jpg', text: 'p.jpg', mediaType: 'image/jpeg' };
    const s = parseSeed(doc([folder, jpg]), read);
    const step = s.steps[1] as { text: string; mediaType: string };
    expect([...contentBytes(step)]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
    expect(() => parseSeed(doc([folder, { ...jpg, text: 'fake.png' }]), read)).toThrow(
      /not a JPEG/,
    );
    expect(() => parseSeed(doc([folder, { ...jpg, text: 'p.png' }]), read)).toThrow(/not a JPEG/);
    // And a JPEG declared as a PNG is refused the other way.
    const png = { ...jpg, id: 'p', name: 'p.png', mediaType: 'image/png' };
    expect(() => parseSeed(doc([folder, png]), read)).toThrow(/not a PNG/);
  });

  it('refuses an SVG that could run or load anything', () => {
    expect(svgProblem('<svg><rect fill="url(#g)"/><a href="#top"/></svg>')).toBeUndefined();
    expect(svgProblem('<svg><script>alert(1)</script></svg>')).toMatch(/script/);
    expect(svgProblem('<svg onload="x()"></svg>')).toMatch(/event handler/);
    expect(svgProblem('<svg><image href="https://example.com/a.png"/></svg>')).toMatch(
      /links outside/,
    );
    expect(svgProblem('<svg><rect style="fill:url(https://x/y)"/></svg>')).toMatch(
      /loads something/,
    );
    expect(svgProblem('<svg><foreignObject/></svg>')).toMatch(/foreignObject/);
    expect(svgProblem('<svg><style>@import "x.css";</style></svg>')).toMatch(/imports/);
  });
});

describe('an external (IPFS) step: its CID is proven to be its bytes, offline', () => {
  const jpeg = (n: number) => {
    const b = new Uint8Array(n);
    b.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let i = 4; i < n; i++) b[i] = (i * 31) & 0xff;
    return b;
  };
  const cidOf = (b: Uint8Array) => rawCidOf(createHash('sha256').update(b).digest());
  const small = jpeg(1000);
  const ext = {
    id: 'e',
    by: 'a',
    do: 'external',
    in: 'f',
    name: 'e.jpg',
    mediaType: 'image/jpeg',
    file: 'e.jpg',
    locator: `ipfs://${cidOf(small)}`,
  };
  const reading = (bytes: Uint8Array) => (f: string) =>
    f === 'e.jpg' ? Buffer.from(bytes).toString('base64') : read(f);

  it('can be a link target, like a file step (PM 2026-12-14: the root links shelf files)', () => {
    const top = { id: 'top', by: 'a', do: 'root' };
    const link = { id: 'l', by: 'a', do: 'link', in: 'top', name: 'again.jpg', target: 'e' };
    const s = parseSeed(doc([folder, ext, top, link]), reading(small));
    expect(s.steps[3]).toEqual(link);
  });

  it('can be edited by its own curator, not by the other (the root page: PM 2026-12-17)', () => {
    const edit = { id: 'ed', by: 'a', do: 'edit', file: 'e', text: 'a.md' };
    const s = parseSeed(doc([folder, ext, edit]), reading(small));
    expect(s.steps[2]).toMatchObject({ id: 'ed', do: 'edit', file: 'e' });
    expect(fileOfStep(s.steps, 'ed')).toBe('e');
    expect(() => parseSeed(doc([folder, ext, { ...edit, by: 'b' }]), reading(small))).toThrow(
      /step ed\.file: "e" is another curator's file/,
    );
  });

  it('is still refused as a link target from another pack: only an earlier step of this seed', () => {
    // A pack names only its own steps (and, with `extends`, its base's): a step id of a separate
    // pack is not one of them, whatever its kind.
    const top = { id: 'top', by: 'a', do: 'root' };
    const link = {
      id: 'l',
      by: 'a',
      do: 'link',
      in: 'top',
      name: 'snake.html',
      target: 'g-snake-html',
    };
    expect(() => parseSeed(doc([folder, ext, top, link]), reading(small))).toThrow(
      /step l\.target: "g-snake-html" is not an earlier step/,
    );
    // Nor any other kind of step: a link names a file.
    expect(() =>
      parseSeed(doc([folder, ext, top, { ...link, target: 'top' }]), reading(small)),
    ).toThrow(/"top" is a root step; expected file or external/);
  });

  it('can be a poll choice: its revision is the file the poll names (the games poll)', () => {
    const other = { ...ext, id: 'e2', name: 'e2.jpg' };
    const poll = {
      id: 'p',
      by: 'a',
      do: 'poll',
      in: 'f',
      name: 'featured.poll.json',
      question: 'Which?',
      choices: [
        { label: 'E', target: 'e' },
        { label: 'E2', target: 'e2' },
      ],
      gate: 'test',
    };
    const seed = parseSeed(doc([folder, ext, other, poll]), reading(small));
    expect(seed.steps[3]).toMatchObject({ do: 'poll', choices: poll.choices });
  });

  it("derives Kubo's CID for one raw block (checked against `ipfs add` 0.43.1 on a real file)", () => {
    // The sha256 of a file Kubo 0.43.1 added with IPFS_ADD_FLAGS as bafkreid3zq3qexfv…
    const sha = Buffer.from(
      '7bcc37025cb55b637a4ca7ebf377ae1114c6bd4e26cd061a4550e1e90378d1b4',
      'hex',
    );
    expect(rawCidOf(sha)).toBe('bafkreid3zq3qexfvlnrxutfh5pzxplqrctdl2trgzudburkq4huqg6grwq');
  });

  it('keeps the address, sha256 and length, and the bytes beside the steps', () => {
    const s = parseSeed(doc([folder, ext]), reading(small));
    expect(s.steps[1]).toMatchObject({
      do: 'external',
      locator: ext.locator,
      length: 1000,
      sha256: `0x${createHash('sha256').update(small).digest('hex')}`,
    });
    expect([...(s.external.get('e') ?? [])]).toEqual([...small]);
  });

  it('takes a file over 1 MiB by its UnixFS root, and refuses its raw CID', () => {
    const max = jpeg(IPFS_RECIPE.chunkSize);
    expect(externalProblem(`ipfs://${cidOf(max)}`, max)).toBeUndefined();
    const over = jpeg(IPFS_RECIPE.chunkSize + 1);
    const root = ipfsCidOf(over);
    expect(root).toMatch(/^bafybei/);
    const s = parseSeed(doc([folder, { ...ext, locator: `ipfs://${root}` }]), reading(over));
    expect(s.steps[1]).toMatchObject({ locator: `ipfs://${root}`, length: 1048577 });
    expect(s.warnings).toEqual([]);
    expect(() =>
      parseSeed(doc([folder, { ...ext, locator: `ipfs://${cidOf(over)}` }]), reading(over)),
    ).toThrow(
      /a raw single-block CID for 1048577 bytes, more than one 1048576-byte chunk: by this seed's recipe \(efs-seed-unixfs\/1\) their CID is the UnixFS root bafybei/,
    );
  });

  it("refuses a CID that isn't these bytes", () => {
    expect(() =>
      parseSeed(doc([folder, { ...ext, locator: `ipfs://${cidOf(jpeg(999))}` }]), reading(small)),
    ).toThrow(/the CID is not these bytes \(their raw CID is bafkrei/);
  });

  it('refuses a dag-pb CID for a one-chunk file, a CIDv0 and anything not a CIDv1 in base32', () => {
    expect(
      externalProblem('ipfs://bafybeier6ud42ptljtfaxrdlknktw54b7ohfpg5h33mosxpxjndxs7xzvm', small),
    ).toMatch(
      /a dag-pb CID for a file of one chunk \(1000 bytes, at most 1048576\): by this seed's recipe \(efs-seed-unixfs\/1\) it is one raw block, bafkrei/,
    );
    expect(externalProblem('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', small)).toMatch(
      /a CIDv0 \(Qm…\): this seed takes only the CIDv1 its recipe \(efs-seed-unixfs\/1\) gives these bytes, bafkrei/,
    );
    for (const cid of [
      'BAFKREID3ZQ3QEXFV',
      'bafyreid3zq3qexfv',
      'zb2rhe5P4gXftAwvA4eXQ5HJwsER2owDyS9sKaQRRVQPn93bA',
    ])
      expect(externalProblem(`ipfs://${cid}`, small), cid).toMatch(
        /not a CIDv1 of a raw block \(bafkrei…\) or a UnixFS file \(bafybei…\)/,
      );
    expect(externalProblem(`https://x.example/ipfs/${cidOf(small)}`, small)).toMatch(/ipfs:\/\//);
    expect(externalProblem(`ipfs://${cidOf(small)}/a.jpg`, small)).toMatch(/nothing after/);
    // Swarm is not a locator the seed proves offline: refused like any other scheme.
    expect(externalProblem(`bzz://${'ab'.repeat(32)}/`, small)).toMatch(/expected ipfs:\/\/<cid>/);
  });

  it('warns of a file over what a reader reads by default, on its length alone', () => {
    // The arithmetic and the words, on lengths: no 50 MiB buffer.
    expect(READER_DEFAULT_MAX_BYTES).toBe(52428800);
    expect(externalSizeWarning('step e (e.jpg)', 52428800)).toBeUndefined();
    expect(externalSizeWarning('step e (e.jpg)', 52428801)).toBe(
      "step e (e.jpg): 52428801 bytes, over the 52428800 bytes (50 MiB) a reader reads of one file by default (the EFS SDK's maxBytes for a whole-file read; the client keeps it): a reader is told the file is too large to open unless that limit is raised. The seed takes the file as given.",
    );
  });

  it('takes a file over the threshold, with the warning in Seed.warnings and not in the digest', () => {
    // The wiring, on the 1000-byte file: parseSeed's readerMaxBytes (READER_DEFAULT_MAX_BYTES
    // unless given) set to 999 so a small file is over it.
    const plain = parseSeed(doc([folder, ext]), reading(small));
    expect(plain.warnings).toEqual([]);
    expect(
      parseSeed(doc([folder, ext]), reading(small), {}, { readerMaxBytes: 1000 }).warnings,
    ).toEqual([]);
    const over = parseSeed(doc([folder, ext]), reading(small), {}, { readerMaxBytes: 999 });
    expect(over.warnings).toEqual([
      "step e (e.jpg): 1000 bytes, over the 999 bytes a reader reads of one file by default (the EFS SDK's maxBytes for a whole-file read; the client keeps it): a reader is told the file is too large to open unless that limit is raised. The seed takes the file as given.",
    ]);
    expect(over.steps).toEqual(plain.steps);
    expect(over.digest).toBe(plain.digest);
  });

  it('takes PNG, JPEG and WebP only, each with its signature', () => {
    expect(() =>
      parseSeed(doc([folder, { ...ext, mediaType: 'image/svg+xml' }]), reading(small)),
    ).toThrow(/mediaType: one of image\/png, image\/jpeg, image\/webp/);
    expect(() =>
      parseSeed(doc([folder, { ...ext, mediaType: 'image/png' }]), reading(small)),
    ).toThrow(/not a PNG/);
    const webp = new Uint8Array([...Buffer.from('RIFF'), 9, 9, 9, 9, ...Buffer.from('WEBPVP8 ')]);
    const w = { ...ext, mediaType: 'image/webp', locator: `ipfs://${cidOf(webp)}` };
    expect(parseSeed(doc([folder, w]), reading(webp)).steps[1]).toMatchObject({ length: 16 });
  });

  describe('Markdown on IPFS (Codex 2026-12-14): exact UTF-8, checked as text', () => {
    const md = (bytes: Uint8Array) => ({
      ...ext,
      name: 'e.md',
      mediaType: 'text/markdown',
      locator: `ipfs://${cidOf(bytes)}`,
    });
    const utf8 = (s: string) => new TextEncoder().encode(s);

    it('takes UTF-8 Markdown, any script, its CID proven like a picture', () => {
      const bytes = utf8(
        '# Héllo, 世界\n\nA [link](https://example.org/) and an emoji: \u{1F510}\n',
      );
      const s = parseSeed(doc([folder, md(bytes)]), reading(bytes));
      expect(s.steps[1]).toMatchObject({
        do: 'external',
        mediaType: 'text/markdown',
        length: bytes.length,
      });
      expect(s.external.get('e')).toEqual(bytes);
    });

    it('refuses bytes that are not UTF-8', () => {
      for (const bad of [
        new Uint8Array([0x23, 0x20, 0xff]),
        new Uint8Array([0xc3]),
        new Uint8Array([0xed, 0xa0, 0x80]),
        new Uint8Array([0xc0, 0xaf]),
      ])
        expect(() => parseSeed(doc([folder, md(bad)]), reading(bad))).toThrow(/not UTF-8 text/);
    });

    it('refuses a byte-order mark (the decoder would drop it, so text and bytes differ)', () => {
      const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('# Title\n')]);
      expect(() => parseSeed(doc([folder, md(bytes)]), reading(bytes))).toThrow(
        /text with a byte-order mark/,
      );
    });

    it('refuses a curator placeholder: an external file is never rendered', () => {
      const bytes = utf8('by {{a}}\n');
      expect(() => parseSeed(doc([folder, md(bytes)]), reading(bytes))).toThrow(
        /curator placeholder/,
      );
    });

    it('still proves the CID: a locator for other bytes is refused', () => {
      const bytes = utf8('# One\n');
      const other = { ...md(utf8('# Two\n')) };
      expect(() => parseSeed(doc([folder, other]), reading(bytes))).toThrow(/ipfs|CID|bytes/i);
    });

    it('takes no other text type (plain text, CSS, JavaScript)', () => {
      const bytes = utf8('x');
      for (const mediaType of ['text/plain', 'text/css', 'text/javascript'])
        expect(() => parseSeed(doc([folder, { ...md(bytes), mediaType }]), reading(bytes))).toThrow(
          /mediaType: one of/,
        );
    });

    it('takes HTML through the same exact UTF-8 check (Codex 2026-12-14)', () => {
      const page = utf8('<!doctype html><title>Pong</title><canvas></canvas>\n');
      const html = { ...md(page), name: 'e.html', mediaType: 'text/html' };
      expect(parseSeed(doc([folder, html]), reading(page)).steps[1]).toMatchObject({
        mediaType: 'text/html',
        length: page.length,
      });
      const latin1 = new Uint8Array([...utf8('<p>caf'), 0xe9, ...utf8('</p>')]);
      expect(() =>
        parseSeed(doc([folder, { ...html, locator: `ipfs://${cidOf(latin1)}` }]), reading(latin1)),
      ).toThrow(/not UTF-8 text/);
    });

    it('lets HTML (only) start with a byte-order mark, published byte for byte (EFS owner: no game is cut)', () => {
      const page = utf8('<!doctype html><title>Dante</title>\n');
      const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...page]);
      const html = { ...md(bom), name: 'e.html', mediaType: 'text/html' };
      const s = parseSeed(doc([folder, html]), reading(bom));
      expect(s.steps[1]).toMatchObject({ mediaType: 'text/html', length: bom.length });
      expect(s.external.get('e')).toEqual(bom);
      // The round trip still covers the mark: a lone mark byte, or a mark then bad UTF-8, fails.
      for (const bad of [
        new Uint8Array([0xef, 0xbb, ...page]),
        new Uint8Array([0xef, 0xbb, 0xbf, 0xff]),
      ])
        expect(() =>
          parseSeed(doc([folder, { ...html, locator: `ipfs://${cidOf(bad)}` }]), reading(bad)),
        ).toThrow(/not UTF-8 text/);
      // So does the placeholder check.
      const ph = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('by {{a}}')]);
      expect(() =>
        parseSeed(doc([folder, { ...html, locator: `ipfs://${cidOf(ph)}` }]), reading(ph)),
      ).toThrow(/curator placeholder/);
    });

    it('still refuses a leading mark in Markdown; a U+FEFF inside the text is an ordinary character', () => {
      const lead = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('# T\n')]);
      expect(() => parseSeed(doc([folder, md(lead)]), reading(lead))).toThrow(/byte-order mark/);
      for (const mediaType of ['text/markdown', 'text/html']) {
        const inner = new Uint8Array([...utf8('a'), 0xef, 0xbb, 0xbf, ...utf8('b\n')]);
        const step = { ...md(inner), mediaType };
        expect(parseSeed(doc([folder, step]), reading(inner)).external.get('e')).toEqual(inner);
      }
    });
  });
});

describe("what `pnpm seed:network` publishes never speaks as v1's personas", () => {
  // The client names the twenty persona accounts on every network (platform/account-names.ts):
  // a label on an account. Words are another thing: a pack as seed:network loads it (no name
  // override) carries none of the names in any text it sends; only the local demo's pack text
  // names its editors (tools/dev/humanode.ts, James 2026-12-11).
  const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
  for (const pack of ['humanode-library-live', 'humanode-library-rehearsal', 'arcade'])
    it(pack, () => {
      const seed = loadSeed(dir(pack));
      const sent = JSON.stringify({ names: seed.names, steps: seed.steps });
      expect(sent).toContain('Editor A');
      for (const p of PERSONAS) expect(sent, p.name).not.toContain(p.name);
    });
});

describe('the live demo pack (PM 2026-12-09)', () => {
  const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
  it('is the Humanode library plus one Biomapper poll step, and no votes', () => {
    const library = loadSeed(dir('humanode-library'));
    const live = loadSeed(dir('humanode-library-live'));
    expect(live.steps.slice(0, library.steps.length).map((s) => s.id)).toEqual(
      library.steps.map((s) => s.id),
    );
    const added = live.steps.slice(library.steps.length);
    expect(added.map((s) => [s.id, s.do])).toEqual([['view-poll', 'poll']]);
    expect(added[0]).toMatchObject({ gate: 'biomapper', countedOn: 5234 });
    expect(live.steps.some((s) => s.do === 'vote')).toBe(false);
  });

  it("a poll step's countedOn is a chain id, and enters the step (so its digest)", () => {
    const x2 = { ...file, id: 'y', name: 'y.md' };
    const poll = {
      id: 'p',
      by: 'a',
      do: 'poll',
      in: 'f',
      name: 'view.poll.json',
      question: 'Which?',
      choices: [
        { label: 'X', target: 'x' },
        { label: 'Y', target: 'y' },
      ],
      gate: 'biomapper',
    };
    const plain = parseSeed(doc([folder, file, x2, poll]), read);
    expect(plain.steps[3]).not.toHaveProperty('countedOn');
    const counted = parseSeed(doc([folder, file, x2, { ...poll, countedOn: 5234 }]), read);
    expect(counted.steps[3]).toMatchObject({ countedOn: 5234 });
    expect(counted.digest).not.toBe(plain.digest);
    for (const bad of [0, -1, 1.5, '5234', '0x877bb6c2d22918563c4688e68b62c2f678cc0bfd'])
      expect(() => parseSeed(doc([folder, file, x2, { ...poll, countedOn: bad }]), read)).toThrow(
        /countedOn.*expected a chain id/,
      );
  });
});

describe('each committed gas reference (PM 2026-12-13)', () => {
  // Measured on the pack as it is now, and on the kind of chain it prices: the Humanode packs on a
  // release-deployer chain with no sample files (as Testnet 5 is made), arcade on the fixture's.
  const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
  const kinds = {
    arcade: { deployment: 'local-fixture', sampleFiles: true },
    'humanode-library': { deployment: 'local-rehearsal', sampleFiles: false },
    'humanode-library-rehearsal': { deployment: 'local-rehearsal', sampleFiles: false },
    'humanode-library-live': { deployment: 'local-rehearsal', sampleFiles: false },
  } as const;
  for (const [pack, kind] of Object.entries(kinds))
    it(pack, () => {
      const ref = JSON.parse(readFileSync(resolve(dir(pack), 'gas-reference.json'), 'utf8'));
      expect(ref.content).toBe(loadSeed(dir(pack)).digest);
      expect(ref.measuredOn).toMatchObject({ chainId: 14853, feeSchedule: 'shanghai', ...kind });
      expect(ref.measuredOn.releaseDigest).toMatch(/^0x[0-9a-f]{64}$/);
    });
});

describe('the library-marks pack (PM 2026-12-13)', () => {
  const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
  it('holds only mark steps: each curator shows /humanode/ and each library folder it has files in', () => {
    const library = loadSeed(dir('humanode-library'));
    const marks = loadSeed(dir('humanode-library-marks'));
    expect(marks.steps.every((s) => s.do === 'mark')).toBe(true);
    expect(marks.names).toEqual(library.names);
    // Where each curator has files or links in the library, by the path steps' words.
    const words = new Map(
      library.steps.flatMap((s) => (s.do === 'path' ? [[s.id, s.words.join('/')] as const] : [])),
    );
    const has = new Set(
      library.steps.flatMap((s) =>
        (s.do === 'file' || s.do === 'link') && words.has(s.in)
          ? [`${s.by}:${words.get(s.in)}`]
          : [],
      ),
    );
    const marked = marks.steps.map((s) => (s.do === 'mark' ? `${s.by}:${s.words.join('/')}` : ''));
    for (const k of has) expect(marked, k).toContain(k);
    for (const by of ['a', 'b']) expect(marked).toContain(`${by}:humanode`);
    // Each curator's /humanode/ first, so the deeper marks find it pinned.
    for (const by of ['a', 'b'])
      expect(marked.filter((k) => k.startsWith(`${by}:`))[0]).toBe(`${by}:humanode`);
  });

  it('a mark step takes folded words the chain accepts, and enters the digest', () => {
    const one = parseSeed(doc([{ id: 'm', by: 'a', do: 'mark', words: ['humanode'] }]), read);
    expect(one.steps[0]).toEqual({ id: 'm', by: 'a', do: 'mark', words: ['humanode'] });
    const two = parseSeed(doc([{ id: 'm', by: 'a', do: 'mark', words: ['humanode', 'x'] }]), read);
    expect(two.digest).not.toBe(one.digest);
    for (const bad of [[], ['Humanode'], ['a/b'], 'humanode'])
      expect(() => parseSeed(doc([{ id: 'm', by: 'a', do: 'mark', words: bad }]), read)).toThrow(
        /words.*folded words/,
      );
  });

  it("adding the mark step changes nothing the library packs publish (their gas references' content digests hold)", () => {
    for (const pack of ['humanode-library', 'humanode-library-rehearsal']) {
      const ref = JSON.parse(readFileSync(resolve(dir(pack), 'gas-reference.json'), 'utf8')) as {
        content: string;
      };
      expect(loadSeed(dir(pack)).digest, pack).toBe(ref.content);
    }
  });
});

describe('the gallery pack (local demo only, PM 2026-12-14)', () => {
  const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
  const gallery = loadSeed(dir('humanode-gallery'));
  const library = loadSeed(dir('humanode-library'));
  const files = gallery.steps.flatMap((s) => (s.do === 'file' ? [s] : []));
  /** Files made for the pack; third-party files are steps named tp-* (their own commit). */
  const own = files.filter((f) => !f.id.startsWith('tp-'));
  const paths = new Map(
    gallery.steps.flatMap((s) => (s.do === 'path' ? [[s.id, s.words.join('/')] as const] : [])),
  );
  const inGallery = (f: (typeof files)[number]) => paths.get(f.in) === 'humanode/gallery';

  it("is Editor A's: the library's names, only paths, files and one mark", () => {
    expect(gallery.names).toEqual(library.names);
    expect(gallery.steps.every((s) => s.by === 'a')).toBe(true);
    expect(new Set(gallery.steps.map((s) => s.do))).toEqual(new Set(['path', 'file', 'mark']));
    expect(gallery.steps.filter((s) => s.do === 'mark')).toHaveLength(1);
  });

  it('holds images only, each under the cap; its own pieces stay small', () => {
    expect(own.filter(inGallery).length).toBeGreaterThanOrEqual(5);
    for (const f of files) {
      expect(['image/svg+xml', 'image/png', 'image/jpeg'], f.name).toContain(f.mediaType);
      expect(contentBytes(f).length, f.name).toBeLessThanOrEqual(16 * 1024);
    }
    for (const f of own)
      expect(contentBytes(f).length, f.name).toBeLessThanOrEqual(
        f.mediaType === 'image/png' ? 2048 : 4096,
      );
  });

  it('every SVG passes the seed check; its own SVGs draw only shapes', () => {
    for (const f of files.filter((x) => x.mediaType === 'image/svg+xml'))
      expect(svgProblem(f.text), f.name).toBeUndefined();
    for (const f of own.filter((x) => x.mediaType === 'image/svg+xml')) {
      expect(f.text, f.name).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
      expect(f.text, f.name).not.toMatch(/<(text|image|use|style)\b|data:|xlink/i);
    }
  });

  it('one tile beside each project card at /humanode/, named after it (any image type)', () => {
    const libPaths = new Map(
      library.steps.flatMap((s) => (s.do === 'path' ? [[s.id, s.words.join('/')] as const] : [])),
    );
    const cards = library.steps.flatMap((s) =>
      s.do === 'file' && libPaths.get(s.in) === 'humanode' && s.name !== 'README.md'
        ? [s.name.replace(/\.md$/, '')]
        : [],
    );
    const tiles = files
      .filter((f) => paths.get(f.in) === 'humanode')
      .map((f) => f.name.replace(/\.(svg|png|jpg)$/, ''));
    expect(tiles.sort()).toEqual(cards.sort());
  });

  it('marks /humanode/gallery/ after a file registers it', () => {
    const at = (p: (s: (typeof gallery.steps)[number]) => boolean) => gallery.steps.findIndex(p);
    const mark = at((s) => s.do === 'mark');
    expect(gallery.steps[mark]).toMatchObject({ by: 'a', words: ['humanode', 'gallery'] });
    expect(at((s) => s.do === 'file' && inGallery(s))).toBeLessThan(mark);
  });

  it('its PNGs are what tools/seed/gallery-png.ts makes, byte for byte', () => {
    for (const [name, picture] of Object.entries(PICTURES)) {
      const f = own.find((x) => x.name === name);
      expect(f, name).toBeDefined();
      if (f)
        expect(
          Buffer.compare(Buffer.from(contentBytes(f)), Buffer.from(encodePicture(picture))),
        ).toBe(0);
    }
  });

  it('SOURCES.md says every image in its own folders was made for this pack', () => {
    const sources = readFileSync(resolve(dir('humanode-gallery'), 'SOURCES.md'), 'utf8');
    for (const sub of ['gallery', 'png', 'tiles'])
      for (const n of readdirSync(resolve(dir('humanode-gallery'), sub))) {
        const size = statSync(resolve(dir('humanode-gallery'), sub, n)).size;
        expect(sources, n).toContain(
          `| \`${sub}/${n}\` | ${size} | made for this pack, 2026-12-14, by Claude Opus 5.5 |`,
        );
      }
    expect(new Set(files.map((f) => `${f.in}/${f.name}`)).size).toBe(files.length);
  });

  it("changes nothing the library packs publish (their gas references' content digests hold)", () => {
    for (const pack of [
      'humanode-library',
      'humanode-library-rehearsal',
      'humanode-library-live',
    ]) {
      const ref = JSON.parse(readFileSync(resolve(dir(pack), 'gas-reference.json'), 'utf8')) as {
        content: string;
      };
      expect(loadSeed(dir(pack)).digest, pack).toBe(ref.content);
    }
  });
});

describe("the gallery pack's third-party files (local demo only, PM 2026-12-14)", () => {
  const root = resolve(import.meta.dirname, 'content', 'humanode-gallery');
  const gallery = loadSeed(root);
  const tp = gallery.steps.filter((s) => s.do === 'file' && s.id.startsWith('tp-'));
  const onDisk = ['tiles', 'gallery', 'catacomb'].flatMap((sub) =>
    readdirSync(resolve(root, 'third-party', sub)).map((n) => `${sub}/${n}`),
  );

  it('are all in third-party/, with a NOTICE, and each has its SOURCES.md row', () => {
    const notice = readFileSync(resolve(root, 'third-party', 'NOTICE'), 'utf8');
    expect(notice).toContain('not covered by this repository');
    expect(notice).toContain('Not cleared for publication on a public chain');
    const sources = readFileSync(resolve(root, 'SOURCES.md'), 'utf8');
    expect(sources).toContain('are not covered by the repository');
    expect(tp).toHaveLength(onDisk.length);
    for (const f of onDisk) {
      const size = statSync(resolve(root, 'third-party', f)).size;
      // Its row: the file, then (bytes out) its size, then what was done and the terms.
      const row = sources.split('\n').find((l) => l.startsWith(`| \`third-party/${f}\` |`));
      expect(row, f).toBeDefined();
      const cells = (row ?? '').split(' | ');
      expect(cells, f).toHaveLength(9);
      expect(cells[6], f).toBe(String(size));
      expect(cells[8], f).toMatch(/used on the EFS owner's decision of 2026-12-14 \|$/);
    }
    expect(sources).not.toMatch(/permission/i);
  });

  it("keeps Catacomb Crawlers' game art in its own steps, last", () => {
    const ids = gallery.steps.map((s) => s.id);
    const art = ids.filter((id) => id.startsWith('tp-catacomb-'));
    expect(art.length).toBeGreaterThan(0);
    expect(ids.slice(-art.length)).toEqual(art);
  });
});

describe('no pack ships a missing address (PM 2026-12-17)', () => {
  // A page drafted before an address is known says ADDRESS-MISSING in its place (the root page's
  // Discord and X links). This fails until the real address replaces it, so it never reaches main.
  const CONTENT = resolve(import.meta.dirname, 'content');
  const textFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const at = resolve(dir, name);
      if (statSync(at).isDirectory()) return textFiles(at);
      return /\.(md|json|html|txt)$/.test(name) ? [at] : [];
    });
  it('holds no ADDRESS-MISSING in any pack', () => {
    const missing = textFiles(CONTENT)
      .filter((f) => readFileSync(f, 'utf8').includes('ADDRESS-MISSING'))
      .map((f) => f.slice(CONTENT.length + 1));
    expect(missing).toEqual([]);
  });
});
