import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { entriesOf, typeOf } from './data-types.ts';
import {
  createsOf,
  DATA_VIEWS,
  FILES_VIEW,
  GOVERNANCE_VIEW,
  homedElsewhere,
  loadsPictures,
  MEDIA_VIEW,
  TAGGED_VIEW,
  viewFromAddress,
  viewInAddress,
  visibleEntries,
} from './data-views.ts';

const row = (name: string, kind: 'file' | 'folder' | 'other' = 'file') =>
  ({
    name,
    kind,
    author: '0xa',
    target:
      kind === 'file'
        ? { kind: 'file', subject: `0x${name}` }
        : kind === 'folder'
          ? { kind: 'folder' }
          : null,
  }) as unknown as FolderRow;

const ROWS = [
  row('README.md'),
  row('themes', 'folder'),
  row('wiki.poll.json'),
  row('lunch.poll.json'),
  row('talk.mp4'),
  row('logo.PNG'),
  row('odd', 'other'),
];
const names = (view: typeof FILES_VIEW, also?: ReadonlySet<string>) =>
  visibleEntries(view, entriesOf(ROWS), also).map((e) => e.row.name);

describe('data types', () => {
  it('recognises a poll by its name, a folder and a file by their kind, anything else as other', () => {
    expect(ROWS.map((r) => typeOf(r).id)).toEqual([
      'file',
      'folder',
      'poll',
      'poll',
      'video',
      'image',
      'other',
    ]);
    expect(typeOf(row('.poll.json')).id).toBe('file');
    expect(typeOf(row('x.poll.json', 'folder')).id).toBe('folder');
    expect(typeOf(row('song.OGG')).id).toBe('audio');
  });

  it('gives each entry a thumbnail: an image its own, a poll what it sets, others their icon', () => {
    const thumb = (r: FolderRow) => {
      const type = typeOf(r);
      return type.thumbnail({ row: r, type }, {});
    };
    expect(thumb(row('logo.png'))).toEqual({
      kind: 'image',
      file: { kind: 'file', subject: '0xlogo.png' },
      name: 'logo.png',
    });
    expect(thumb(row('view.poll.json'))).toEqual({ kind: 'icon', icon: 'palette' });
    expect(thumb(row('wiki.poll.json'))).toEqual({ kind: 'icon', icon: 'house' });
    expect(thumb(row('lunch.poll.json'))).toEqual({ kind: 'icon', icon: 'check-to-slot' });
    expect(thumb(row('themes', 'folder'))).toEqual({ kind: 'icon', icon: 'folder' });
    expect(thumb(row('talk.mp4'))).toEqual({ kind: 'icon', icon: 'film' });
  });
});

describe('data views', () => {
  it('Files shows every type without another home, and leaves the polls to Governance', () => {
    expect(names(FILES_VIEW)).toEqual(['README.md', 'themes', 'talk.mp4', 'logo.PNG', 'odd']);
  });

  it('Files lists a poll as the file it is when the person asks for polls there', () => {
    expect(names(FILES_VIEW, new Set(['poll']))).toEqual(ROWS.map((r) => r.name));
    expect(homedElsewhere(FILES_VIEW).map((t) => t.id)).toEqual(['poll']);
    expect(homedElsewhere(GOVERNANCE_VIEW)).toEqual([]);
  });

  it('Governance shows the polls, in the listing’s order', () => {
    expect(names(GOVERNANCE_VIEW)).toEqual(['wiki.poll.json', 'lunch.poll.json']);
  });

  it('Tagged shows none of the place’s entries (it lists what is tagged there)', () => {
    expect(names(TAGGED_VIEW)).toEqual([]);
  });

  it('Media shows the image, audio and video types', () => {
    expect(names(MEDIA_VIEW)).toEqual(['talk.mp4', 'logo.PNG']);
  });

  it('each View offers its own types’ create actions', () => {
    expect(createsOf(FILES_VIEW).map((c) => c.id)).toEqual([
      'folder',
      'text',
      'readme',
      'upload',
      'videoLink',
    ]);
    expect(createsOf(TAGGED_VIEW)).toEqual([]);
    expect(createsOf(GOVERNANCE_VIEW).map((c) => c.id)).toEqual(['poll']);
    // A video link has no extension, so Media (which lists by extension) never offers one.
    expect(createsOf(MEDIA_VIEW).map((c) => c.id)).toEqual(['upload']);
  });

  it('reads the View from the address: none is Files, old pane names open Files', () => {
    expect(viewFromAddress(undefined)).toBe(FILES_VIEW);
    expect(viewFromAddress('governance')).toBe(GOVERNANCE_VIEW);
    expect(viewFromAddress('media')).toBe(MEDIA_VIEW);
    for (const old of ['overview', 'wiki', 'files', 'preview', 'nonsense'])
      expect(viewFromAddress(old)).toBe(FILES_VIEW);
  });

  it('writes no View in the address for Files', () => {
    expect(DATA_VIEWS.map((v) => viewInAddress(v))).toEqual([
      undefined,
      'governance',
      'media',
      'tagged',
    ]);
  });
});

describe('loadsPictures: the Media View alone reads pictures (James, 2026-12-14)', () => {
  it('true for Media; false for Files (list or icons), Governance and Tagged', () => {
    expect(loadsPictures(MEDIA_VIEW)).toBe(true);
    expect(DATA_VIEWS.filter(loadsPictures)).toEqual([MEDIA_VIEW]);
    expect(loadsPictures(FILES_VIEW)).toBe(false);
    expect(loadsPictures(GOVERNANCE_VIEW)).toBe(false);
    expect(loadsPictures(TAGGED_VIEW)).toBe(false);
    // The flag alone is not enough: only a grid of tiles draws pictures.
    expect(loadsPictures({ ...MEDIA_VIEW, layout: 'rows' })).toBe(false);
    expect(loadsPictures({ ...FILES_VIEW, layout: 'grid' })).toBe(false);
  });
});
