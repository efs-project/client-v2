// The library cleanup overlay (PM, 2026-12-14): a new version of each of the Humanode library's
// fourteen cards and guides, by the curator who wrote the first, then B's adopts of the three
// cards linked in getting-started. The text is the PM's, copied byte for byte: these hashes are
// the handoff's files (shots/2026-12-14-library-cleanup/), so a change to the text fails here.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentBytes, loadSeed, type Step } from './content.ts';

const dir = (name: string) => resolve(import.meta.dirname, 'content', name);
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** Each file the overlay edits (its library step), the new text and that text's sha256. */
const HANDOFF: readonly { file: string; text: string; sha256: string }[] = [
  {
    file: 'projects-readme',
    text: 'readme-a.md',
    sha256: '630742b0b68eb6072590005b82415d3148783160898c48a5c5f26ca32383b285',
  },
  {
    file: 'botkiller',
    text: 'botkiller.md',
    sha256: 'aa3ce142f15093d3349a943bb4f7775b9cf62a54507e5a7cef6735809047cf96',
  },
  {
    file: 'biomapper',
    text: 'biomapper.md',
    sha256: '1dc4f744e025e613bc459be937bbe5cf341c1d21fdc054088e8e85060f0994aa',
  },
  {
    file: 'botbasher',
    text: 'botbasher.md',
    sha256: '88c9cc687759a7837e058de7aece87dee42d8fae4abb597a63f0e4e90c889778',
  },
  {
    file: 'vortex',
    text: 'vortex.md',
    sha256: 'ee58323fe64e4d864bce26800aa203dc4125300e93f2e739b2a8fe771448ae41',
  },
  {
    file: 'catacomb-crawlers',
    text: 'catacomb-crawlers.md',
    sha256: 'cc21458b88d4062c6d2765fcf71f89bd0665790bc7229b7cd169cdcb968f4ea7',
  },
  {
    file: 'launcher',
    text: 'launcher.md',
    sha256: '20335918ee5762b7eed446038b1158eac98a91099271db437616555eaacb7e37',
  },
  {
    file: 'safe',
    text: 'safe.md',
    sha256: '7797325c9d1516cd9e4823e1087622818a77e77eac57f98894d4a16397ff801d',
  },
  {
    file: 'start-readme',
    text: 'readme-b.md',
    sha256: 'af73bde38f89f64aa0f191805853e2d2a3afbe09002911b7bde13a289fc77caa',
  },
  {
    file: 'what-this-library-is',
    text: 'what-this-library-is.md',
    sha256: '67a96b606386945c92449cd15dcff65354f8bdb4d96a6479a073bdddf7198b29',
  },
  {
    file: 'get-test-hmnd',
    text: 'get-test-hmnd.md',
    sha256: '4634718533fdc983569e96547b0bba2ff95210327f68be915e5ed5ce5deff6f1',
  },
  {
    file: 'what-biomapper-proves',
    text: 'what-biomapper-proves.md',
    sha256: '1929b34ab016e93a53b6e47b590fafd8ee1bf55177bc2a65debc00d4fb22be5c',
  },
  {
    file: 'verify-on-testnet5',
    text: 'verify-on-testnet5.md',
    sha256: 'c3dd75f78daee9d4e5fbcf1da80aa6bf24dbf9b22d906f76240e8141e5e61f0e',
  },
  {
    file: 'governance',
    text: 'governance.md',
    sha256: '5b116d6bfb22dd0824cbb0e15f0bb7a5e3845d43cc15b8347f41f102b9dcb5fe',
  },
];

describe('the library cleanup overlay (PM, 2026-12-14)', () => {
  const library = loadSeed(dir('humanode-library'));
  const cleanup = loadSeed(dir('humanode-library-cleanup'));
  const own = cleanup.steps.slice(library.steps.length);
  const edits = own.filter((s): s is Extract<Step, { do: 'edit' }> => s.do === 'edit');
  const byId = new Map(library.steps.map((s) => [s.id, s]));

  it('is the whole library, unchanged, then its own seventeen steps', () => {
    expect(cleanup.names).toEqual(library.names);
    expect(JSON.stringify(cleanup.steps.slice(0, library.steps.length))).toBe(
      JSON.stringify(library.steps),
    );
    expect(own).toHaveLength(17);
    expect(own.slice(0, 14).every((s) => s.do === 'edit')).toBe(true);
    expect(own.slice(14).every((s) => s.do === 'adopt')).toBe(true);
  });

  it("edits each of the fourteen files once, by the curator who wrote it: A's eight, B's six", () => {
    expect(edits.map((e) => e.file)).toEqual(HANDOFF.map((h) => h.file));
    for (const e of edits) expect(e.by, e.id).toBe(byId.get(e.file)?.by);
    expect(edits.filter((e) => e.by === 'a')).toHaveLength(8);
    expect(edits.filter((e) => e.by === 'b')).toHaveLength(6);
  });

  it("publishes the handoff's files byte for byte (sha256), with no by-line or placeholder", () => {
    for (const [i, h] of HANDOFF.entries()) {
      const onDisk = readFileSync(resolve(dir('humanode-library-cleanup'), h.text));
      expect(sha256(onDisk), h.text).toBe(h.sha256);
      const e = edits[i] as Extract<Step, { do: 'edit' }>;
      expect(sha256(contentBytes(e)), h.text).toBe(h.sha256);
      expect(onDisk.toString('utf8'), h.text).not.toMatch(
        /Card by|Guide by|\{\{|not the publisher/,
      );
    }
  });

  it("then B adopts the new BotKiller, Biomapper and Vortex, the cards B's getting-started links", () => {
    const adopts = own.filter((s) => s.do === 'adopt');
    const links = library.steps.filter((s) => s.do === 'link' && s.by === 'b');
    const editOf = new Map(edits.map((e) => [e.id, e.file]));
    expect(adopts.every((a) => a.by === 'b')).toBe(true);
    expect(adopts.map((a) => (a.do === 'adopt' ? editOf.get(a.revision) : ''))).toEqual(
      links.map((l) => (l.do === 'link' ? l.target : '')),
    );
  });
});
