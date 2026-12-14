import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { featuredFile, featuredRevision, featuredRow, withFeaturedFirst } from './featured.ts';
import type { PlaceSetting } from './place-settings.ts';

const file = (name: string, subject: string, head: string): FolderRow =>
  ({
    name,
    kind: 'file',
    target: { kind: 'file', subject },
    author: '0xa',
    admission: 1n,
    head: { record: head, revision: 1n },
  }) as unknown as FolderRow;
const folder = { name: 'docs', kind: 'folder', target: { kind: 'folder' } } as unknown as FolderRow;

const botkiller = file('botkiller.md', '0xF0', '0xB0');
const biomapper = file('biomapper.md', '0xF1', '0xB1');
const vortex = file('vortex.md', '0xF2', '0xB2');
const rows = [folder, biomapper, botkiller, vortex];

type DecidedBy = 'votes' | 'tie' | 'no-votes';
const won = (target: string, decidedBy: DecidedBy = 'votes', stale = false): PlaceSetting =>
  ({
    status: 'poll',
    source: {},
    outcome: {
      phase: 'won',
      winner: { target, label: 'x', question: 'q', decidedBy },
      ...(stale ? { stale: { retry: () => {} } } : {}),
    },
  }) as unknown as PlaceSetting;

/** The whole rule: the setting, then its file (by head, else the read), then its row. */
const at = (
  setting: PlaceSetting | undefined,
  o: { list?: readonly FolderRow[]; read?: string | null } = {},
) => {
  const list = o.list ?? rows;
  const revision = featuredRevision(setting);
  return revision === undefined
    ? undefined
    : featuredRow(list, featuredFile(list, revision, o.read));
};

describe('the featured file (featured.ts)', () => {
  it('the winner by votes: its file, as the list shows it (case aside)', () => {
    expect(at(won('0xb2'))).toBe(vortex);
  });
  it('a tie: the SDK names its first tied choice, and that one is featured', () => {
    expect(at(won('0xB0', 'tie'))).toBe(botkiller);
  });
  it('no votes yet: nothing', () => {
    expect(featuredRevision(won('0xB0', 'no-votes'))).toBeUndefined();
    expect(at(won('0xB0', 'no-votes'))).toBeUndefined();
  });
  it('by file: a card with a newer version since stays featured (its revision read to its file)', () => {
    // The winner is an older revision of vortex.md: no row shows it as HEAD; the read names the file.
    expect(at(won('0xA2'), { read: '0xf2' })).toBe(vortex);
    expect(at(won('0xA2'))).toBeUndefined(); // not read yet: nothing moves
    expect(at(won('0xA2'), { read: null })).toBeUndefined(); // no file's revision, or unreadable
  });
  it('a winner not in the list (another folder’s file, or on a page not read yet): nothing', () => {
    expect(at(won('0xC0'), { read: '0xF9' })).toBeUndefined();
    expect(at(won('0xB2'), { list: [folder, botkiller], read: '0xF2' })).toBeUndefined();
  });
  it('a poll whose publisher is outside the view is not found at the place: nothing', () => {
    // place-settings.ts looks the name up in the place Lens only: such a poll reads as none.
    expect(at({ status: 'none' })).toBeUndefined();
    expect(at(undefined)).toBeUndefined();
  });
  it('still reading, failed, unknown, or a choice that stands for no file: nothing', () => {
    expect(at({ status: 'reading' })).toBeUndefined();
    expect(at({ status: 'unknown' })).toBeUndefined();
    for (const phase of ['failed', 'unvoted', 'no-change'])
      expect(at({ status: 'poll', outcome: { phase } } as unknown as PlaceSetting)).toBeUndefined();
    expect(at({ status: 'poll', outcome: undefined } as unknown as PlaceSetting)).toBeUndefined();
  });
  it("a winner kept from this visit's last read while a re-read failed stays (as the Wiki's)", () => {
    expect(at(won('0xB1', 'votes', true))).toBe(biomapper);
  });
  it('only a file row is featured, never a folder', () => {
    expect(featuredRow(rows, undefined)).toBeUndefined();
    expect(featuredRow([folder], '0xf0')).toBeUndefined();
  });
});

describe('withFeaturedFirst: the "As listed" order', () => {
  it('puts the featured row first and keeps the others in the SDK order', () => {
    expect(withFeaturedFirst(rows, vortex, 'listed')).toEqual([
      vortex,
      folder,
      biomapper,
      botkiller,
    ]);
    expect(rows).toEqual([folder, biomapper, botkiller, vortex]);
  });
  it("the person's own sort wins: any other order is left as it is", () => {
    for (const order of ['name', 'nameDesc', 'recent', 'kind', 'size'] as const)
      expect(withFeaturedFirst(rows, vortex, order)).toBe(rows);
  });
  it('nothing featured, or a row not among these: unchanged', () => {
    expect(withFeaturedFirst(rows, undefined, 'listed')).toBe(rows);
    expect(withFeaturedFirst(rows, file('other.md', '0xF8', '0xD0'), 'listed')).toBe(rows);
  });
});
