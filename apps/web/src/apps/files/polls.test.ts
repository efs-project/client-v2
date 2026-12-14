import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { placeToCheck } from './place-settings.ts';
import {
  FEATURED_POLL,
  PLAIN_POLL,
  pollStem,
  pollsAt,
  pollWords,
  SETTING_POLLS,
  settingPoll,
  settingRow,
  WIKI_POLL,
} from './polls.ts';
import { VIEW_POLL } from './view-model.ts';

const row = (name: string, kind: 'file' | 'folder' = 'file') =>
  ({
    name,
    kind,
    author: `0xa${name.length}`,
    target: kind === 'file' ? { kind: 'file', subject: `0x${name}` } : { kind: 'folder' },
  }) as unknown as FolderRow;

const names = (rows: readonly FolderRow[]) => pollsAt(rows).map((p) => p.name);

describe('the featured poll is a setting poll by its exact name only (PM 2026-12-14)', () => {
  const decidesOf = (name: string) => SETTING_POLLS.find((s) => s.name === name)?.decides;
  const send = (name: string) =>
    placeToCheck({
      decides: decidesOf(name),
      file: { kind: 'file', subject: '0xpoll' } as never,
      folder: { kind: 'path', words: ['x'] } as never,
      name,
      shownBy: '0xA',
    });
  it('featured.poll.json decides what is listed first, and is checked against its place', () => {
    expect(FEATURED_POLL).toBe('featured.poll.json');
    expect(pollsAt([row(FEATURED_POLL)])[0]?.decides).toBe('featured');
    expect(send(FEATURED_POLL)).not.toBe('exact');
  });
  it('a poll file by any other name still takes the plain path (voted on as opened)', () => {
    for (const name of [
      'lunch.poll.json',
      'Featured.poll.json',
      'FEATURED.POLL.JSON',
      'my-featured.poll.json',
      'featured.poll.json.txt',
      'featured.json',
    ]) {
      expect(decidesOf(name)).toBeUndefined();
      expect(pollsAt([row(name)]).every((p) => p.decides === undefined)).toBe(true);
      expect(send(name)).toBe('exact');
    }
  });
  it('the look and the front page keep their names and their path', () => {
    expect(decidesOf(VIEW_POLL)).toBe('theme');
    expect(decidesOf(WIKI_POLL)).toBe('front-page');
    expect(SETTING_POLLS.map((s) => s.decides)).toEqual(['theme', 'front-page', 'featured']);
  });
});

describe('pollsAt', () => {
  it('lists the view poll, which decides the folder’s look', () => {
    expect(pollsAt([row('README.md'), row(VIEW_POLL)])).toEqual([
      {
        name: VIEW_POLL,
        author: `0xa${VIEW_POLL.length}`,
        file: { kind: 'file', subject: `0x${VIEW_POLL}` },
        decides: 'theme',
      },
    ]);
  });

  it('finds every file named <something>.poll.json, and nothing else', () => {
    expect(
      names([
        row('README.md'),
        row('lunch.poll.json'),
        row('poll.json'),
        row('.poll.json'),
        row('lunch.poll.json.txt'),
        row('Lunch.POLL.JSON'),
        row('folder.poll.json', 'folder'),
      ]),
    ).toEqual(['lunch.poll.json']);
    expect(pollsAt([row('README.md')])).toEqual([]);
    expect(pollsAt([row(VIEW_POLL, 'folder')])).toEqual([]);
  });

  it('puts the view poll first, then the plain polls by name; only the view poll decides', () => {
    const polls = pollsAt([
      row('zebra.poll.json'),
      row('README.md'),
      row('apple.poll.json'),
      row(VIEW_POLL),
      row('Mango.poll.json'),
    ]);
    expect(polls.map((p) => p.name)).toEqual([
      VIEW_POLL,
      'Mango.poll.json',
      'apple.poll.json',
      'zebra.poll.json',
    ]);
    expect(polls.map((p) => p.decides)).toEqual(['theme', undefined, undefined, undefined]);
  });

  it('wiki.poll.json is the front-page poll: after the look, before the plain polls', () => {
    const polls = pollsAt([
      row('apple.poll.json'),
      row(WIKI_POLL),
      row(VIEW_POLL),
      row('Wiki.poll.json'),
    ]);
    expect(polls.map((p) => [p.name, p.decides])).toEqual([
      [VIEW_POLL, 'theme'],
      [WIKI_POLL, 'front-page'],
      ['Wiki.poll.json', undefined],
      ['apple.poll.json', undefined],
    ]);
  });

  it('one table row per setting: its exact name, what it sets and what its winner does', () => {
    expect(SETTING_POLLS.map((s) => [s.decides, s.name])).toEqual([
      ['theme', VIEW_POLL],
      ['front-page', WIKI_POLL],
      ['featured', FEATURED_POLL],
    ]);
    expect(settingPoll('featured').sets).toBe('files.poll.sets.featured');
    expect(settingPoll('featured').unvotedSetsNothing).toBe(true);
    expect(settingPoll('front-page').sets).toBe('files.poll.sets.frontPage');
    expect(settingPoll('front-page').does).toBe('files.poll.does.frontPage');
    expect(pollWords('theme').effect.now).toBe('files.poll.effect.look.now');
    // A plain poll sets nothing: its words never say it applies.
    expect(pollWords(undefined)).toBe(PLAIN_POLL);
    expect(settingRow([row('README.md'), row(WIKI_POLL)], 'front-page')?.name).toBe(WIKI_POLL);
    expect(settingRow([row(WIKI_POLL, 'folder')], 'front-page')).toBeUndefined();
    expect(settingRow([row(VIEW_POLL)], 'front-page')).toBeUndefined();
  });

  it('a plain poll is called by its name without .poll.json', () => {
    expect(pollStem('lunch.poll.json')).toBe('lunch');
    expect(pollStem('README.md')).toBe('README.md');
  });
});
