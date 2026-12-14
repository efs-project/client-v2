import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import {
  featuredFile,
  featuredReading,
  featuredRevision,
  featuredRow,
  REVISION_TRIES,
  RevisionFiles,
  withFeaturedFirst,
} from './featured.ts';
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

describe('RevisionFiles: which file a winning revision belongs to, read with a bound', () => {
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  };
  it('an answer is kept: read once, then known on every repaint', async () => {
    const read = vi.fn(async () => '0xf2');
    const files = new RevisionFiles(read);
    const visit = {};
    expect(files.fileOf(visit, '0xa2')).toBeUndefined();
    await flush();
    for (let i = 0; i < 5; i += 1) expect(files.fileOf(visit, '0xa2')).toBe('0xf2');
    expect(files.fileOf({}, '0xa2')).toBe('0xf2');
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('no file’s revision (null) is kept too: not asked again', async () => {
    const read = vi.fn(async () => null);
    const files = new RevisionFiles(read);
    const visit = {};
    files.fileOf(visit, '0xa2');
    await flush();
    expect(files.fileOf(visit, '0xa2')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('unanswered: at most REVISION_TRIES reads per visit, however many repaints; a new visit tries again', async () => {
    const read = vi.fn(async () => undefined);
    const files = new RevisionFiles(read);
    const visit = {};
    for (let i = 0; i < 20; i += 1) {
      expect(files.fileOf(visit, '0xa2')).toBeUndefined();
      await flush();
    }
    expect(REVISION_TRIES).toBe(2);
    expect(read).toHaveBeenCalledTimes(REVISION_TRIES);
    const again = {};
    for (let i = 0; i < 20; i += 1) {
      files.fileOf(again, '0xa2');
      await flush();
    }
    expect(read).toHaveBeenCalledTimes(2 * REVISION_TRIES);
  });
  it('a read that throws counts as unanswered, within the same bound', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = vi.fn(async (): Promise<string | undefined> => {
      throw new Error('rpc down');
    });
    const files = new RevisionFiles(read);
    const visit = {};
    for (let i = 0; i < 10; i += 1) {
      files.fileOf(visit, '0xa2');
      await flush();
    }
    expect(read).toHaveBeenCalledTimes(REVISION_TRIES);
    error.mockRestore();
  });
  it('one read out at a time: repaints while it is out ask nothing more', () => {
    const read = vi.fn(() => new Promise<string | undefined>(() => {}));
    const files = new RevisionFiles(read);
    const visit = {};
    for (let i = 0; i < 10; i += 1) files.fileOf(visit, '0xa2');
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('featuredReading: the cue while the featured poll is read (PM 2026-12-14)', () => {
  it('no featured poll here, or the lookup not answered yet: nothing', () => {
    expect(featuredReading(undefined)).toBe(false);
    for (const status of ['reading', 'none', 'unknown'] as const)
      expect(featuredReading({ status } as PlaceSetting)).toBe(false);
  });
  it('a featured poll found, its outcome not read yet: the line', () => {
    expect(
      featuredReading({
        status: 'poll',
        source: {},
        outcome: undefined,
      } as unknown as PlaceSetting),
    ).toBe(true);
  });
  it('its outcome read, whatever it says: gone', () => {
    expect(featuredReading(won('0xb0'))).toBe(false);
    expect(featuredReading(won('0xb0', 'no-votes'))).toBe(false);
    for (const phase of ['failed', 'unvoted', 'no-change'])
      expect(
        featuredReading({
          status: 'poll',
          source: {},
          outcome: { phase },
        } as unknown as PlaceSetting),
      ).toBe(false);
  });
});
